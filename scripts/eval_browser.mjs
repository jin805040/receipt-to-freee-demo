// ブラウザ内OCRの評価: ローカルの Edge（ヘッドレス）で画像を読み取り、正解と比べる。
// 依存なし（Node 24 の fetch と WebSocket で DevTools Protocol を使う）。サイトは 127.0.0.1 で配信しておくこと。
// 使い方:
//   node scripts/eval_browser.mjs tune      … 調整に使った6枚（site/samples/truth.json）
//   node scripts/eval_browser.mjs holdout   … 調整に使っていない12枚（site/samples/holdout/truth.json）
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const set = process.argv[2] ?? "holdout";
const base = process.argv[3] ?? "http://127.0.0.1:8765/";
const edge = process.env.EDGE ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const port = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let cases;
if (set === "tune") {
  cases = JSON.parse(readFileSync("site/samples/truth.json", "utf8")).map((t) => ({ ...t, image: "samples/" + t.image }));
} else {
  cases = JSON.parse(readFileSync("site/samples/holdout/truth.json", "utf8"))
    .flatMap((t) => ["_scan.png", "_photo.jpg"].map((s) => ({ ...t, image: `samples/holdout/${t.stem}${s}` })));
}

const proc = spawn(edge, ["--headless=new", "--disable-gpu", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "p05edge-"))}`, "about:blank"], { stdio: "ignore" });

async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Edge に接続できません");
}

const ws = new WebSocket(await target());
await new Promise((r) => (ws.onopen = r));
let seq = 0; const waiting = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result?.result?.value;

const fields = ["date", "payee", "total", "invoice_no", "account", "tax_mode"];
const results = [];
for (const t of cases) {
  await send("Page.navigate", { url: `${base}?image=${encodeURIComponent(t.image)}&debug=1` });
  const t0 = Date.now();
  let out = null;
  while (Date.now() - t0 < 180000) {
    await sleep(500);
    const txt = await evaluate("document.getElementById('debug')?.textContent ?? null");
    if (txt) { out = JSON.parse(txt); break; }
  }
  if (!out) { results.push({ image: t.image, error: "timeout" }); console.log(t.image, "timeout"); continue; }
  const r = out.receipt;
  const correct = {};
  for (const f of fields) correct[f] = r[f] === t[f];
  const parts = (r.tax_parts ?? []).map((p) => [p.rate, p.base, p.tax]);
  correct.tax_parts = JSON.stringify(parts) === JSON.stringify(t.tax_parts);
  const ok = Object.values(correct).filter(Boolean).length;
  results.push({ image: t.image, mode: out.mode, correct, got: Object.fromEntries(fields.map((f) => [f, r[f]])), parts, ocr_text: out.text });
  console.log(t.image, `${ok}/${Object.keys(correct).length}`, out.mode, Object.entries(correct).filter(([, v]) => !v).map(([k]) => k).join(","));
}
const all = results.flatMap((x) => (x.correct ? Object.values(x.correct) : [false]));
const byField = Object.fromEntries([...fields, "tax_parts"].map((f) => {
  const v = results.map((x) => x.correct?.[f] ?? false);
  return [f, v.filter(Boolean).length / v.length];
}));
const summary = { set, date: new Date().toISOString(), images: results.length,
  field_accuracy: all.filter(Boolean).length / all.length,
  all_fields_correct: results.filter((x) => x.correct && Object.values(x.correct).every(Boolean)).length,
  by_field: byField, results };
writeFileSync(`eval/browser_ocr_${set}.json`, JSON.stringify(summary, null, 2));
console.log("field accuracy:", summary.field_accuracy.toFixed(3), "all-correct images:", summary.all_fields_correct + "/" + results.length);
console.log(JSON.stringify(byField));
ws.close(); proc.kill();
