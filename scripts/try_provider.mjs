// 中継サーバーを通さずに、Workers AI の1つのモデルへ画像を送って応答を確かめる（調査用）。
// wrangler の getPlatformProxy で、ログイン済みのアカウントの AI バインディングを使う。
// 使い方: node scripts/try_provider.mjs cf-gemma4 site/samples/private/real_01.jpg [raw]
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const require = createRequire(new URL("../worker/package.json", import.meta.url));
const { getPlatformProxy } = await import(pathToFileURL(require.resolve("wrangler")).href);
const { providers } = await import("../worker/src/providers.js");

const [name, path, raw] = process.argv.slice(2);
const { env, dispose } = await getPlatformProxy({ configPath: "worker/wrangler.toml" });
if (raw) {                       // 生の応答の形を見る
  const ai = env.AI;
  env.AI = { run: async (m, i) => { const o = await ai.run(m, i); console.log("RAW:", JSON.stringify(o).slice(0, 1500)); return o; } };
}
const bytes = new Uint8Array(readFileSync(path));
const t0 = Date.now();
try {
  const out = await providers[name].read(bytes, "image/jpeg", env);
  console.log(`${name} ${((Date.now() - t0) / 1000).toFixed(1)}秒\n${out.text}`);
} catch (e) {
  console.log(`${name} エラー: ${e.message}`, String(e.stack ?? "").slice(0, 300));
} finally { await dispose(); }
