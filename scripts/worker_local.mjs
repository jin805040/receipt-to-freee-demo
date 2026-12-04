// 中継サーバー（worker/）をこのPCだけで動かす（127.0.0.1:8787）。Cloudflare のアカウントや wrangler は不要。
// 使い方: node scripts/worker_local.mjs [mock]
//   読み取りAIは PROVIDER 環境変数で選ぶ（既定 mock＝外部に送らない）。回数は PC のメモリ上で数える
import http from "node:http";
import worker from "../worker/src/index.js";

const mem = new Map();
const env = {
  ...process.env,
  PROVIDER: process.argv[2] ?? process.env.PROVIDER ?? "mock",
  ALLOWED_ORIGINS: "http://127.0.0.1:8765",
  ALLOW_NO_TURNSTILE: "true",
  PER_IP_DAILY: process.env.PER_IP_DAILY ?? "50",
  GLOBAL_DAILY: process.env.GLOBAL_DAILY ?? "200",
  COUNTER: { get: async (k) => mem.get(k) ?? null, put: async (k, v) => void mem.set(k, v) },
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks);
  const r = await worker.fetch(new Request(`http://127.0.0.1:8787${req.url}`, { method: req.method, headers: req.headers, body }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(8787, "127.0.0.1", () => console.log(`中継サーバー（${env.PROVIDER}）: http://127.0.0.1:8787`));
