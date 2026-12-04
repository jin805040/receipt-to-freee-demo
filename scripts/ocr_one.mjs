// 1枚の画像をブラウザ内OCR（公開ページと同じ処理）で読み取り、読み取った文字と抽出結果を JSON で書き出す。
// 使い方: サイトを 127.0.0.1:8765 で配信してから
//   node scripts/ocr_one.mjs samples/private/real_01.jpg eval/private/real_01_tesseract.json
// 実物の画像は site/samples/private/、結果は eval/private/ に置く（どちらも .gitignore 済み）
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// 3つ目の引数で読み取り部品を選べる（例: "reader=vlm&vlm=http://127.0.0.1:8787"）
// 環境変数 BASE で配信先を変えられる。UPLOAD=1 なら ?image= ではなく、利用者と同じくファイル選択で画像を渡す
// （その場合 image はこのPC上の画像のパス）
const [image, out, extra = ""] = process.argv.slice(2);
const base = process.env.BASE ?? "http://127.0.0.1:8765/";
const upload = process.env.UPLOAD === "1";
const edge = process.env.EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9336;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// HEADED=1 なら画面を表示して動かす（公開URLの Turnstile はヘッドレスを止めるため）
const proc = spawn(edge, [...(process.env.HEADED === "1" ? [] : ["--headless=new"]), "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "p05one-"))}`, "about:blank"], { stdio: "ignore" });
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
const evalJs = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.result?.value;
if (upload) {
  await send("Page.navigate", { url: `${base}?debug=1${extra ? "&" + extra : ""}` });
  for (let i = 0; i < 120 && !(await evalJs("/準備できました/.test(document.getElementById('status')?.textContent ?? '')")); i++) await sleep(500);
  console.log("読み取り方式:", await evalJs("[...document.querySelectorAll('#reader option')].map(o=>o.value+(o.selected?'*':'')).join(',')"));
  const { result } = await send("Runtime.evaluate", { expression: "document.getElementById('file')" });
  const backendNodeId = (await send("DOM.describeNode", { objectId: result.result.objectId })).result.node.backendNodeId;
  await send("DOM.setFileInputFiles", { files: [resolve(image)], backendNodeId });
} else {
  await send("Page.navigate", { url: `${base}?image=${encodeURIComponent(image)}&debug=1${extra ? "&" + extra : ""}` });
}
let v = null;
for (let i = 0; i < 180 && !v; i++) {
  await sleep(500);
  v = (await send("Runtime.evaluate", { expression: "document.getElementById('debug')?.textContent ?? null", returnByValue: true })).result?.result?.value;
}
const status = v ? "" : await evalJs("document.getElementById('status')?.textContent");
ws.close(); proc.kill();
if (!v) { console.error("時間切れ:", status); process.exit(1); }
writeFileSync(out, v);
const d = JSON.parse(v);
console.log(d.mode);
console.log("---- OCR の文字 ----\n" + d.text);
const r = d.receipt;
console.log("---- 抽出 ----", JSON.stringify({ date: r.date, payee: r.payee, total: r.total, invoice_no: r.invoice_no, account: r.account, tax_mode: r.tax_mode, tax_parts: r.tax_parts }));
