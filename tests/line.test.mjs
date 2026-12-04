// LINE の受付・返信（worker/src/line.js）の試験。LINE の API は偽物に差し替え、外部には送らない。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../worker/src/index.js";
import { providers } from "../worker/src/providers.js";

const SECRET = "test-secret";
const sign = (body) => createHmac("sha256", SECRET).update(body).digest("base64");
const kv = () => { const m = new Map(); return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v) }; };
const env = (over = {}) => ({ LINE_CHANNEL_SECRET: SECRET, LINE_CHANNEL_ACCESS_TOKEN: "tok", PROVIDER: "fake",
  LINE_PER_USER_DAILY: "2", GLOBAL_DAILY: "10", WEB_URL: "https://web.example", COUNTER: kv(), ...over });
const RECEIPT = "サンプル商店\n登録番号 T1234567890123\n2026年11月28日\nお茶 ¥324\n合計 ¥324\n(8%対象 ¥324 内消費税 ¥24)\n";

// LINE の API への通信を記録して、決まった応答を返す
function fakeLine() {
  const sent = [];
  globalThis.fetch = async (url, init = {}) => {
    sent.push({ url: String(url), body: init.body ? JSON.parse(init.body) : null, auth: init.headers?.authorization });
    if (String(url).includes("/content")) return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });
    return new Response("{}");
  };
  return sent;
}
const hook = (events, sig) => {
  const body = JSON.stringify({ events });
  return new Request("https://w.example/api/line", { method: "POST", body, headers: { "x-line-signature": sig ?? sign(body) } });
};
const imageEvent = (user = "U1") => ({ type: "message", replyToken: "rt", source: { userId: user }, message: { type: "image", id: "m1" } });
const replies = (sent) => sent.filter((s) => s.url.endsWith("/message/reply")).map((s) => s.body.messages[0].text);

providers.fake = { read: async () => ({ model: "fake-model", text: RECEIPT }) };

test("署名が正しくない・設定が無い Webhook は受け付けない", async () => {
  fakeLine();
  assert.equal((await worker.fetch(hook([imageEvent()], "bad"), env(), {})).status, 401);
  assert.equal((await worker.fetch(hook([imageEvent()]), env({ LINE_CHANNEL_SECRET: "" }), {})).status, 503);
});

test("写真を送ると、読み取った項目を返信する", async () => {
  const sent = fakeLine();
  const res = await worker.fetch(hook([imageEvent()]), env(), {});
  assert.equal(res.status, 200);
  assert.ok(sent.some((s) => s.url.endsWith("/message/m1/content") && s.auth === "Bearer tok"));
  const [text] = replies(sent);
  assert.match(text, /日付: 2026-11-28/);
  assert.match(text, /合計: ¥324/);
  assert.match(text, /登録番号: T1234567890123/);
  assert.match(text, /本日の残り 1 回/);
  assert.match(text, /https:\/\/web\.example/);
});

test("文章で読み取りAIを切り替えられる（利用者ごと・許可した一覧の中だけ）", async () => {
  const sent = fakeLine();
  const real = providers["cf-qwen"];
  providers["cf-qwen"] = { read: async () => ({ model: "qwen-fake", text: RECEIPT }) };
  const e = env({ ALLOWED_PROVIDERS: "cf-qwen", LINE_PER_USER_DAILY: "5" });
  const text = (t, user = "U3") => hook([{ type: "message", replyToken: "rt", source: { userId: user }, message: { type: "text", text: t } }]);
  await worker.fetch(text("Qwen にして"), e, {});
  assert.match(replies(sent).at(-1), /Qwen3\.8 27B に変えました/);
  await worker.fetch(hook([imageEvent("U3")]), e, {});
  assert.match(replies(sent).at(-1), /読み取り: qwen-fake/);
  await worker.fetch(hook([imageEvent("U4")]), e, {});                       // 別の利用者は既定のまま
  assert.match(replies(sent).at(-1), /読み取り: fake-model/);
  await worker.fetch(text("モデル"), e, {});
  assert.match(replies(sent).at(-1), /今の読み取りAI: Qwen3\.8 27B/);
  await worker.fetch(text("mistral", "U5"), env(), {});                    // 一覧に無いAIは選べない
  assert.match(replies(sent).at(-1), /今は使えません/);
  providers["cf-qwen"] = real;
});

test("LINE の利用者ごとに1日の回数で止まる。文字のメッセージには使い方を返す", async () => {
  const sent = fakeLine();
  const e = env();
  for (let i = 0; i < 3; i++) await worker.fetch(hook([imageEvent("U2")]), e, {});
  const r = replies(sent);
  assert.match(r[2], /上限（2回）/);
  await worker.fetch(hook([{ type: "message", replyToken: "rt", source: { userId: "U2" }, message: { type: "text", text: "使い方" } }]), e, {});
  assert.match(replies(sent).at(-1), /写真を送ってください/);
});
