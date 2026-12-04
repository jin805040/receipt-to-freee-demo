// 中継サーバー（Cloudflare Workers）: 公開ページから画像を受け取り、画像を読めるAI（VLM）で文字に書き起こして返す。
// - API キーはここ（Workers の秘密の環境変数）だけが持つ。ページには置かない
// - 画像は保存しない・記録しない（ログに画像や書き起こしを出さない）
// - 公開デモを止めないための制限: 送ってよいページの限定・ロボット対策（Turnstile）・1人1日の回数・全体の1日上限・
//   画像サイズの上限・停止スイッチ（ENABLED=false）
// 読み取りAIは providers/ で差し替える（PROVIDER 環境変数）。ルール処理（項目の取り出し）はページ側で共通。
import { providers } from "./providers.js";
import { lineWebhook } from "./line.js";

const json = (body, status, headers) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });

// UTC の日付で数える（Workers AI の無料枠が 00:00 UTC＝日本時間 9:00 に戻るのに合わせる）
const today = () => new Date().toISOString().slice(0, 10);

// 送ってよいページ: 同じURLの画面（方式A）＋ ALLOWED_ORIGINS に書いた場所
function corsHeaders(req, env) {
  const origin = req.headers.get("origin") ?? "";
  const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  allowed.push(new URL(req.url).origin);
  return allowed.includes(origin)
    ? { "access-control-allow-origin": origin, "access-control-allow-methods": "POST, OPTIONS", vary: "origin" }
    : null;
}

async function verifyTurnstile(token, ip, env) {
  if (!env.TURNSTILE_SECRET) return env.ALLOW_NO_TURNSTILE === "true";     // ローカル試験だけ省略を許す
  if (!token) return false;
  const body = new FormData();
  body.append("secret", env.TURNSTILE_SECRET);
  body.append("response", token);
  if (ip) body.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  const d = await r.json().catch(() => ({}));
  return d.success === true;
}

// 回数の数え方: KV に「日付:ip」「日付:all」のキーで件数を持つ（翌々日に自動で消える）。
// KV は厳密な同時実行の制御はできないため、上限は「おおよそ」。厳密にするなら Durable Objects に替える。
// ip には Web 版は IP アドレス、LINE 版は "line:<利用者ID>" を渡す。全体の上限は共通
async function takeQuota(ip, env, perIp = Number(env.PER_IP_DAILY ?? 5)) {
  const global = Number(env.GLOBAL_DAILY ?? 100);
  const d = today(), kIp = `${d}:ip:${ip}`, kAll = `${d}:all`;
  const [nIp, nAll] = await Promise.all([env.COUNTER.get(kIp), env.COUNTER.get(kAll)]).then((v) => v.map((x) => Number(x ?? 0)));
  if (nAll >= global) return { ok: false, reason: "global", remaining: 0 };
  if (nIp >= perIp) return { ok: false, reason: "ip", remaining: 0 };
  const ttl = { expirationTtl: 2 * 86400 };
  await Promise.all([env.COUNTER.put(kIp, String(nIp + 1), ttl), env.COUNTER.put(kAll, String(nAll + 1), ttl)]);
  return { ok: true, remaining: Math.min(perIp - nIp - 1, global - nAll - 1) };
}

// 画面で選べる読み取りAI: 既定（PROVIDER）を先頭に、ALLOWED_PROVIDERS（カンマ区切り）を続ける。回数は全モデル合算
const selectable = (env) => [...new Set([env.PROVIDER ?? "mock", ...(env.ALLOWED_PROVIDERS ?? "").split(",").map((s) => s.trim()).filter(Boolean)])]
  .filter((id) => providers[id]);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    // 画面のファイルは ASSETS が返す（/api/* 以外。通常は Worker のコードまで来ない）
    if (env.ASSETS && !url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const path = url.pathname.replace(/^\/api(?=\/)/, "");          // /api/read と /read の両方を受ける
    // LINE の Webhook（LINE のサーバーから呼ばれる。CORS・Turnstile ではなく署名で確かめる）
    if (path === "/line" && req.method === "POST") return lineWebhook(req, env, ctx, takeQuota);
    const cors = corsHeaders(req, env);
    if (req.method === "OPTIONS") return cors ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 403 });
    if (path === "/health") {
      return json({ ok: true, enabled: env.ENABLED !== "false", provider: env.PROVIDER, perIpDaily: Number(env.PER_IP_DAILY ?? 5),
        providers: selectable(env).map((id) => ({ id, label: providers[id]?.label ?? id })),
        turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? "" }, 200, cors ?? {});
    }
    if (path !== "/read" || req.method !== "POST") return json({ message: "見つかりません" }, 404, cors ?? {});
    if (!cors) return json({ message: "このページからは使えません" }, 403);
    if (env.ENABLED === "false") return json({ message: "現在、画像を読めるAIでの読み取りは停止中です。ブラウザ内OCRを使ってください" }, 503, cors);

    const maxBytes = Number(env.MAX_IMAGE_BYTES ?? 1_500_000);
    if (Number(req.headers.get("content-length") ?? 0) > maxBytes + 100_000) return json({ message: "画像が大きすぎます" }, 413, cors);
    let form;
    try { form = await req.formData(); } catch { return json({ message: "送信の形式が正しくありません" }, 400, cors); }
    const image = form.get("image");
    if (!image || typeof image === "string") return json({ message: "画像がありません" }, 400, cors);
    if (!["image/jpeg", "image/png", "image/webp"].includes(image.type)) return json({ message: "JPEG・PNG・WebP の画像だけ受け付けます" }, 415, cors);
    if (image.size > maxBytes) return json({ message: "画像が大きすぎます" }, 413, cors);

    // 読み取りAIの選択: 許可した一覧（既定 PROVIDER ＋ ALLOWED_PROVIDERS）の中だけ。指定なしは既定
    const want = form.get("model");
    if (want && !selectable(env).includes(want)) return json({ message: "選べない読み取りAIです" }, 400, cors);
    const pid = want || env.PROVIDER || "mock";

    const ip = req.headers.get("cf-connecting-ip") ?? "local";
    if (!(await verifyTurnstile(form.get("token"), ip, env))) return json({ message: "ロボット対策の確認に失敗しました。ページを読み込み直してください" }, 403, cors);
    const q = await takeQuota(ip, env);
    if (!q.ok) {
      const message = q.reason === "global"
        ? "本日のデモの上限に達しました。明日また試すか、ブラウザ内OCRを使ってください"
        : `この端末からの本日の回数の上限（AI 合わせて${env.PER_IP_DAILY ?? 5}回）に達しました。ブラウザ内OCRは回数の制限なく使えます`;
      return json({ message, remaining: 0 }, 429, cors);
    }

    const provider = providers[pid];
    if (!provider) return json({ message: "読み取りAIの設定がありません" }, 500, cors);
    try {
      const bytes = new Uint8Array(await image.arrayBuffer());
      const { text, model } = await provider.read(bytes, image.type, env);
      return json({ text, model, remaining: q.remaining }, 200, cors);
    } catch (e) {
      console.error("provider error:", e?.status ?? "", e?.name ?? "");          // 画像・本文はログに出さない
      return json({ message: "読み取りAIでエラーが起きました。少し待ってから試すか、ブラウザ内OCRを使ってください" }, 502, cors);
    }
  },
};
