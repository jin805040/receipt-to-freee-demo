// 中継サーバー（worker/）の制限が効くかの試験。外部には送らない（読み取りAIは mock、Turnstile は省略設定）。
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker/src/index.js";

const ORIGIN = "https://example.github.io";
function kv() {
  const m = new Map();
  return { get: async (k) => m.get(k) ?? null, put: async (k, v) => void m.set(k, v), _m: m };
}
const baseEnv = (over = {}) => ({ ALLOWED_ORIGINS: ORIGIN, PROVIDER: "mock", ALLOW_NO_TURNSTILE: "true",
  PER_IP_DAILY: "2", GLOBAL_DAILY: "3", COUNTER: kv(), ...over });
function post({ origin = ORIGIN, ip = "1.1.1.1", type = "image/jpeg", size = 1000 } = {}) {
  const fd = new FormData();
  fd.append("image", new Blob([new Uint8Array(size)], { type }), "r.jpg");
  fd.append("token", "");
  const headers = { "cf-connecting-ip": ip };
  if (origin) headers.origin = origin;
  return new Request("https://w.example/read", { method: "POST", body: fd, headers });
}

test("許可したページからの画像は読み取り結果と残り回数を返す", async () => {
  const res = await worker.fetch(post(), baseEnv());
  assert.equal(res.status, 200);
  const d = await res.json();
  assert.equal(d.model, "mock");
  assert.equal(d.remaining, 1);
  assert.equal(res.headers.get("access-control-allow-origin"), ORIGIN);
});

test("許可していないページからは使えない", async () => {
  assert.equal((await worker.fetch(post({ origin: "https://evil.example" }), baseEnv())).status, 403);
  assert.equal((await worker.fetch(post({ origin: null }), baseEnv())).status, 403);
});

test("1人1日の回数と全体の1日上限で止まる", async () => {
  const env = baseEnv();
  assert.equal((await worker.fetch(post({ ip: "a" }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ip: "a" }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ip: "a" }), env)).status, 429);   // 1人2回まで
  assert.equal((await worker.fetch(post({ ip: "b" }), env)).status, 200);   // 全体で3回目
  const r = await worker.fetch(post({ ip: "c" }), env);                      // 全体の上限
  assert.equal(r.status, 429);
  assert.match((await r.json()).message, /本日のデモの上限/);
});

test("方式A: 同じURLの画面から /api/read で使え、画面のファイルは ASSETS が返す", async () => {
  const fd = new FormData();
  fd.append("image", new Blob([new Uint8Array(10)], { type: "image/jpeg" }), "r.jpg");
  const same = new Request("https://app.example/api/read", { method: "POST", body: fd, headers: { origin: "https://app.example", "cf-connecting-ip": "z" } });
  assert.equal((await worker.fetch(same, baseEnv({ ALLOWED_ORIGINS: "" }))).status, 200);
  const h = await (await worker.fetch(new Request("https://app.example/api/health"), baseEnv({ TURNSTILE_SITE_KEY: "0xSITE" }))).json();
  assert.equal(h.turnstileSiteKey, "0xSITE");
  const assets = { fetch: async () => new Response("page") };
  assert.equal(await (await worker.fetch(new Request("https://app.example/index.html"), baseEnv({ ASSETS: assets }))).text(), "page");
});

test("読み取りAIは許可した一覧から選べ、回数は全モデル合算", async () => {
  const env = baseEnv({ PROVIDER: "mock", ALLOWED_PROVIDERS: "mock2", PER_IP_DAILY: "3", GLOBAL_DAILY: "10" });
  const { providers } = await import("../worker/src/providers.js");
  providers.mock2 = { label: "試験2", read: async () => ({ model: "mock2", text: "x" }) };
  const h = await (await worker.fetch(new Request("https://w.example/api/health"), env)).json();
  assert.deepEqual(h.providers.map((p) => p.id), ["mock", "mock2"]);
  assert.equal(h.perIpDaily, 3);
  const withModel = (m) => {
    const f = new FormData();
    f.append("image", new Blob([new Uint8Array(10)], { type: "image/jpeg" }), "r.jpg");
    if (m) f.append("model", m);
    return new Request("https://w.example/api/read", { method: "POST", body: f, headers: { origin: ORIGIN, "cf-connecting-ip": "m" } });
  };
  assert.equal((await (await worker.fetch(withModel("mock2"), env)).json()).model, "mock2");
  assert.equal((await (await worker.fetch(withModel(null), env)).json()).model, "mock");
  assert.equal((await worker.fetch(withModel("cf-qwen"), env)).status, 400);           // 一覧にないAI
  assert.equal((await worker.fetch(withModel("mock"), env)).status, 200);              // 3回目
  assert.equal((await worker.fetch(withModel("mock2"), env)).status, 429);             // 合算で4回目は止まる
  delete providers.mock2;
});

test("停止スイッチ・サイズ・形式・Turnstile", async () => {
  assert.equal((await worker.fetch(post(), baseEnv({ ENABLED: "false" }))).status, 503);
  assert.equal((await worker.fetch(post({ size: 2000 }), baseEnv({ MAX_IMAGE_BYTES: "1000" }))).status, 413);
  assert.equal((await worker.fetch(post({ type: "image/gif" }), baseEnv())).status, 415);
  assert.equal((await worker.fetch(post(), baseEnv({ ALLOW_NO_TURNSTILE: "false" }))).status, 403);  // 秘密鍵なし＝拒否
});
