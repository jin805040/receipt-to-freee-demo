// LINE の受付・返信（Messaging API の Webhook）。
// 流れ: LINE で写真を送る → この Worker が署名を確かめる → 画像を LINE から取得 → 画像を読めるAIで書き起こし
//       → ページと同じルール（site/core/receipt.js）で項目を取り出す → 結果を LINE に返信
// - 秘密の値（LINE_CHANNEL_SECRET・LINE_CHANNEL_ACCESS_TOKEN）は Workers の秘密の環境変数だけに置く
// - 画像・書き起こしは保存しない・ログに出さない
// - 回数: LINE の利用者ごとに1日 LINE_PER_USER_DAILY 回（全体の1日上限は Web 版と共通）
import { processText } from "../../site/core/receipt.js";
import ACC from "../../site/config/accounts.json" with { type: "json" };
import EXP from "../../site/config/export_freee.json" with { type: "json" };
import { providers, selectable } from "./providers.js";

const LINE_API = "https://api.line.me/v2/bot";
const LINE_DATA = "https://api-data.line.me/v2/bot";

// X-Line-Signature = base64(HMAC-SHA256(チャネルシークレット, 受け取った本文))
export async function verifySignature(body, signature, secret) {
  if (!signature || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  const expected = btoa(String.fromCharCode(...mac));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

const yen = (n) => (n == null ? "—" : `¥${Number(n).toLocaleString("ja-JP")}`);

// 返信の文面（LINE のテキストは 5,000 字まで。短くまとめる）
export function formatReply(out, model, remaining, webUrl) {
  const r = out.receipt;
  const lines = [
    "レシートを読み取りました（AI の読み取り結果です。必ず確認してください）",
    "",
    `日付: ${r.date ?? "—"}`,
    `支払先: ${r.payee ?? "—"}`,
    `合計: ${yen(r.total)}`,
    `登録番号: ${r.invoice_no ?? "—"}`,
    `勘定科目（候補）: ${r.account ?? "—"}`,
  ];
  for (const p of r.tax_parts ?? []) lines.push(`${p.rate}%対象: ${yen(p.base)}（税 ${yen(p.tax)}）`);
  const issues = (r.issues ?? []).filter((i) => i.level !== "info");
  if (issues.length) { lines.push("", "確認が必要な点:"); for (const i of issues.slice(0, 5)) lines.push(`・${i.message}`); }
  lines.push("", `読み取り: ${model}・本日の残り ${remaining} 回`);
  lines.push("別の AI で読み直すときは「qwen」か「mistral」と送ってから、写真を送り直してください");
  if (webUrl) lines.push(`freee 取込CSV が必要なときは Web 版で: ${webUrl}`);
  return lines.join("\n").slice(0, 4900);
}

// LINE の規約（公式アカウントAPI利用規約 5条4項）: 利用者の同意と、いつでも見られるプライバシーポリシーが必要
const HELP = (webUrl, n) => [
  "領収書・レシートの写真を送ってください。日付・支払先・合計・税率ごとの内訳・登録番号を読み取って返信します。",
  `・画像は AI（Cloudflare Workers AI）で読み取ります。保存はしません`,
  `・1人1日 ${n} 回までです`,
  "・カード番号・氏名など個人情報が写っている画像は送らないでください（デモです）",
  webUrl ? `・写真を送ると、プライバシーポリシーに同意したものとします: ${webUrl}/privacy.html` : "",
  webUrl ? `・Web 版（CSV の保存・修正ができます）: ${webUrl}` : "",
  "・読み取りAIを変えるときは「qwen」または「mistral」と送ってください（「モデル」で今の設定を確認）",
].filter(Boolean).join("\n");

// 文章でのモデル切り替え。利用者ごとの選択を KV に30日だけ覚える（プライバシーポリシーに記載）
const MODEL_WORDS = [
  [/qwen|クエン|くえん/i, "cf-qwen"],
  [/mistral|ミストラル|みすとらる/i, "cf-mistral"],
];
const SHORT = { "cf-mistral": "Mistral Small 3.1", "cf-qwen": "Qwen3.8 27B" };
const shortName = (id) => SHORT[id] ?? id;
const prefKey = (userId) => `pref:line:${userId}`;

async function chosenProvider(userId, env) {
  const list = selectable(env);
  const saved = await env.COUNTER?.get(prefKey(userId)).catch(() => null);
  return list.includes(saved) ? saved : list[0];
}

// 文字のメッセージ: モデルの切り替え・確認。それ以外は使い方を返す
async function handleText(ev, env, webUrl, perUser) {
  const userId = ev.source?.userId ?? "unknown";
  const text = (ev.message.text ?? "").trim();
  const list = selectable(env);
  const hit = MODEL_WORDS.find(([re]) => re.test(text));
  if (hit) {
    if (!list.includes(hit[1])) return reply(ev.replyToken, `そのモデルは今は使えません。選べるのは ${list.map(shortName).join("・")} です。`, env);
    await env.COUNTER.put(prefKey(userId), hit[1], { expirationTtl: 30 * 86400 });
    return reply(ev.replyToken, `読み取りAIを ${shortName(hit[1])} に変えました。写真を送ってください。\n（30日間この設定を使います。回数は AI を合わせて1日${perUser}回です）`, env);
  }
  if (/^(モデル|もでる|model)/i.test(text)) {
    const now = await chosenProvider(userId, env);
    return reply(ev.replyToken, `今の読み取りAI: ${shortName(now)}\n選べるAI: ${list.map((id) => `${shortName(id)}（「${id.replace(/^cf-/, "")}」と送る）`).join("、")}`, env);
  }
  return reply(ev.replyToken, HELP(webUrl, perUser), env);
}

async function lineFetch(url, env, init = {}) {
  return fetch(url, { ...init, headers: { authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`, ...(init.headers ?? {}) } });
}

async function reply(token, text, env) {
  const r = await lineFetch(`${LINE_API}/message/reply`, env, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ replyToken: token, messages: [{ type: "text", text }] }),
  });
  if (!r.ok) console.error("line reply error:", r.status);
}

// 1件のイベントを処理する（Webhook の応答を返したあと waitUntil で動かす）
export async function handleEvent(ev, env, takeQuota) {
  const webUrl = env.WEB_URL ?? "";
  const perUser = Number(env.LINE_PER_USER_DAILY ?? 3);
  if (ev.type === "follow") return reply(ev.replyToken, HELP(webUrl, perUser), env);
  if (ev.type === "message" && ev.message?.type === "text") return handleText(ev, env, webUrl, perUser);
  if (ev.type !== "message" || ev.message?.type !== "image") return;
  if (env.ENABLED === "false") return reply(ev.replyToken, "現在、読み取りは停止中です。", env);

  const userId = ev.source?.userId ?? "unknown";
  const q = await takeQuota(`line:${userId}`, env, perUser);
  if (!q.ok) {
    return reply(ev.replyToken, q.reason === "global"
      ? "本日のデモの上限に達しました。明日また試してください。"
      : `本日の回数の上限（${perUser}回）に達しました。明日また試してください。`, env);
  }
  // 読み取り中の表示（失敗しても続ける）
  lineFetch(`${LINE_API}/chat/loading/start`, env, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chatId: userId, loadingSeconds: 30 }) }).catch(() => {});

  const img = await lineFetch(`${LINE_DATA}/message/${ev.message.id}/content`, env);
  const type = (img.headers.get("content-type") ?? "").split(";")[0];
  const bytes = img.ok ? new Uint8Array(await img.arrayBuffer()) : null;
  const maxBytes = Number(env.LINE_MAX_IMAGE_BYTES ?? 5_000_000);
  if (!bytes || !["image/jpeg", "image/png", "image/webp"].includes(type) || bytes.length > maxBytes) {
    return reply(ev.replyToken, "画像を受け取れませんでした（JPEG・PNG・WebP、5MB まで）。", env);
  }
  try {
    const provider = providers[await chosenProvider(userId, env)];
    const { text, model } = await provider.read(bytes, type, env);
    const out = processText(text, ACC, EXP, undefined, "L-" + Date.now());
    await reply(ev.replyToken, formatReply(out, model, q.remaining, webUrl), env);
  } catch (e) {
    console.error("line read error:", e?.status ?? "", e?.name ?? "");          // 画像・本文はログに出さない
    await reply(ev.replyToken, "読み取りでエラーが起きました。少し待ってから送り直してください。", env);
  }
}

// Webhook の入口: 署名を確かめてすぐ 200 を返し、処理は waitUntil で続ける（LINE の待ち時間を超えないように）
export async function lineWebhook(req, env, ctx, takeQuota) {
  if (!env.LINE_CHANNEL_SECRET || !env.LINE_CHANNEL_ACCESS_TOKEN) return new Response("LINE is not configured", { status: 503 });
  const body = await req.text();
  if (!(await verifySignature(body, req.headers.get("x-line-signature"), env.LINE_CHANNEL_SECRET))) return new Response("bad signature", { status: 401 });
  let events = [];
  try { events = JSON.parse(body).events ?? []; } catch { return new Response("bad body", { status: 400 }); }
  const work = Promise.all(events.map((ev) => handleEvent(ev, env, takeQuota).catch((e) => console.error("line event error:", e?.name ?? ""))));
  if (ctx?.waitUntil) ctx.waitUntil(work); else await work;
  return new Response("ok");
}
