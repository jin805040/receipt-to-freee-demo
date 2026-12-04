// 画面の証拠写真: Edge（ヘッドレス）でサンプル画像を実際に読み取らせ、結果が出た画面を撮る。
// 使い方: サイトを 127.0.0.1:8765 で配信してから node scripts/screenshot.mjs <出力フォルダ>
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const out = process.argv[2] ?? "docs/evidence";
mkdirSync(out, { recursive: true });
const base = process.env.BASE ?? "http://127.0.0.1:8765/";   // 方式A（wrangler dev）は BASE=http://127.0.0.1:8790/
const edge = process.env.EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9335;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "p05shot-"))}`, "about:blank"], { stdio: "ignore" });

let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page")?.webSocketDebuggerUrl; } catch {}
  await sleep(200);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0; const waiting = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });

const shots = [
  { name: "p05-pc.png", width: 1280, height: 900, mobile: false },
  { name: "p05-mobile.png", width: 390, height: 844, mobile: true },
];
for (const s of shots) {
  await send("Emulation.setDeviceMetricsOverride", { width: s.width, height: s.height, deviceScaleFactor: 1, mobile: s.mobile });
  await send("Page.navigate", { url: `${base}?image=samples/mixed_photo.jpg` });
  let ok = false;
  for (let i = 0; i < 120 && !ok; i++) {
    await sleep(500);
    ok = (await send("Runtime.evaluate", { expression: "!!document.querySelector('#csv-table tr, table tbody tr')", returnByValue: true })).result?.result?.value;
  }
  await sleep(800);
  const overflow = (await send("Runtime.evaluate", { expression: "document.documentElement.scrollWidth > innerWidth", returnByValue: true })).result?.result?.value;
  const { result } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: s.width, height: await (async () => (await send("Runtime.evaluate", { expression: "document.documentElement.scrollHeight", returnByValue: true })).result.result.value)(), scale: 1 } });
  writeFileSync(join(out, s.name), Buffer.from(result.data, "base64"));
  console.log(`${s.name}: 結果表示=${ok ? "あり" : "なし（時間切れ）"} 横はみ出し=${overflow ? "あり" : "なし"}`);
}
ws.close(); proc.kill();
