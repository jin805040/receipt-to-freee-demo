// OCR の設定と前処理の組み合わせを1枚の画像で比べる（実験用）。公開ページの処理は変えない。
// 使い方: サイトを 127.0.0.1:8765 で配信してから
//   node scripts/ocr_variants.mjs samples/private/real_01.jpg eval/private/real_01_variants.json
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [image, out] = process.argv.slice(2);
const base = "http://127.0.0.1:8765/";
const edge = process.env.EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9337;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "p05var-"))}`, "about:blank"], { stdio: "ignore" });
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
await send("Page.navigate", { url: base });
for (let i = 0; i < 60; i++) {
  await sleep(500);
  if ((await send("Runtime.evaluate", { expression: "!!window.Tesseract", returnByValue: true })).result?.result?.value) break;
}

// ページ内で実行する実験コード
const expr = `(async () => {
  const core = await import("./core/receipt.js");
  const ACC = await (await fetch("config/accounts.json")).json();
  const EXP = await (await fetch("config/export_freee.json")).json();
  const c = window.APP_CONFIG.tesseract;
  const worker = await Tesseract.createWorker("jpn", 1, { workerPath: c.workerPath, corePath: c.corePath, langPath: c.langPath, gzip: false });
  const bmp = await createImageBitmap(await (await fetch(${JSON.stringify(image)})).blob());
  function canvasOf(scale, mode) {
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const g = cv.getContext("2d"); g.drawImage(bmp, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h), p = d.data;
    const gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = 0.299 * p[4*i] + 0.587 * p[4*i+1] + 0.114 * p[4*i+2];
    let outv = gray;
    if (mode === "contrast") outv = gray.map((v) => Math.max(0, Math.min(255, (v - 128) * 1.4 + 128)));
    if (mode === "otsu") {
      const hist = new Array(256).fill(0); for (const v of gray) hist[v | 0]++;
      let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
      let sB = 0, wB = 0, best = 0, th = 128;
      for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = w*h - wB; if (!wF) break; sB += t * hist[t];
        const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) ** 2; if (between > best) { best = between; th = t; } }
      outv = gray.map((v) => (v > th ? 255 : 0));
    }
    if (mode === "adaptive") {           // 局所平均との差で白黒にする（影・ムラに強い）
      const r = Math.round(Math.max(w, h) / 40); const I = new Float64Array((w+1)*(h+1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += gray[y*w+x]; I[(y+1)*(w+1)+x+1] = I[y*(w+1)+x+1] + row; } }
      outv = new Float32Array(w*h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x-r), x1 = Math.min(w, x+r+1), y0 = Math.max(0, y-r), y1 = Math.min(h, y+r+1);
        const s = I[y1*(w+1)+x1] - I[y0*(w+1)+x1] - I[y1*(w+1)+x0] + I[y0*(w+1)+x0];
        outv[y*w+x] = gray[y*w+x] < (s / ((x1-x0)*(y1-y0))) * 0.88 ? 0 : 255;
      }
    }
    for (let i = 0; i < w * h; i++) { p[4*i] = p[4*i+1] = p[4*i+2] = outv[i]; }
    g.putImageData(d, 0, 0); return cv;
  }
  const results = [];
  for (const scale of [1, 1.6, 2.2]) for (const mode of ["contrast", "otsu", "adaptive"]) for (const psm of ["3", "4", "6"]) {
    await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: "1" });
    const t0 = performance.now();
    const { data } = await worker.recognize(canvasOf(scale, mode));
    const r = core.processText(data.text, ACC, EXP, "2026-12-04").receipt;
    results.push({ scale, mode, psm, ms: Math.round(performance.now() - t0), text: data.text,
      got: { date: r.date, payee: r.payee, total: r.total, invoice_no: r.invoice_no, account: r.account, tax_mode: r.tax_mode,
             tax_parts: r.tax_parts.map((p) => [p.rate, p.base, p.tax]) } });
  }
  await worker.terminate();
  return JSON.stringify(results);
})()`;
const res = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, timeout: 900000 });
ws.close(); proc.kill();
const v = res.result?.result?.value;
if (!v) { console.error(JSON.stringify(res).slice(0, 500)); process.exit(1); }
writeFileSync(out, v);
console.log("保存:", out, JSON.parse(v).length, "通り");
