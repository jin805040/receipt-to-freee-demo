// 画像 → ブラウザ内OCR → ルール処理（core/receipt.js）→ 確認・修正 → freee 取込CSV。どこにも送信しない。
import * as core from "./core/receipt.js";

const cfg = window.APP_CONFIG;
const $ = (id) => document.getElementById(id);
let ACC = null, EXP = null;   // 勘定科目の辞書と CSV の形式（config/*.json）
let ocr = null;       // Tesseract.js の worker（部品が置かれていない場合は null）
let last = null;       // 直近の結果（JSON）
let lastText = "";

function setStatus(msg, cls = "") {
  $("status").textContent = msg;
  $("status").className = cls;
}

function loadScript(src) {
  return new Promise((ok, ng) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => ng(new Error(src + " を読み込めません"));
    document.head.appendChild(s);
  });
}

async function initConfig() {
  ACC = await (await fetch("config/accounts.json")).json();
  EXP = await (await fetch("config/export_freee.json")).json();
  const names = [...new Set([...ACC.rules.map((r) => r.account), ACC.default_account])].sort();
  for (const a of names) {
    const o = document.createElement("option"); o.value = a; $("accounts").appendChild(o);
  }
}

async function initOcr() {
  try {
    await loadScript(cfg.tesseract.script);
  } catch {
    return false;   // OCR の部品が未配置（ライセンス審査中など）。テキスト貼り付けとサンプルは使える
  }
  const head = await fetch(cfg.tesseract.langPath + cfg.tesseract.lang + ".traineddata", { method: "HEAD" }).catch(() => null);
  if (!head || !head.ok) return false;   // 日本語の学習データが未配置
  ocr = await window.Tesseract.createWorker(cfg.tesseract.lang, 1, {
    workerPath: cfg.tesseract.workerPath,
    corePath: cfg.tesseract.corePath,
    langPath: cfg.tesseract.langPath,
    gzip: false,                 // tessdata_fast の .traineddata を圧縮せずに置く
    logger: (m) => {
      if (m.status === "recognizing text") {
        $("progress").hidden = false; $("progress").value = m.progress;
      }
    },
  });
  return true;
}

// 読み取り前の下処理: 長辺を約1800pxにそろえ、グレースケール化してコントラストを上げる
async function preprocess(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(2.5, 1800 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const y = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
    const v = Math.max(0, Math.min(255, (y - 128) * 1.4 + 128));
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
  }
  g.putImageData(d, 0, 0);
  return c;
}

async function handleImage(file) {
  if (!ocr) { setStatus("OCR の部品が読み込まれていません。テキストの貼り付けかサンプルを使ってください", "warn"); return; }
  $("preview").src = URL.createObjectURL(file);
  $("preview-wrap").hidden = false;
  setStatus("文字を読み取っています（ブラウザ内で処理中。初回は日本語データの読み込みに時間がかかります）…");
  const t0 = performance.now();
  const canvas = await preprocess(file);
  const { data } = await ocr.recognize(canvas);
  $("progress").hidden = true;
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  run(data.text, `実際の読み取り（ブラウザ内OCR・${sec}秒）`);
}

function run(text, modeLabel) {
  lastText = text;
  last = core.processText(text, ACC, EXP, undefined, "R-" + Date.now());
  $("mode").textContent = modeLabel;
  render();
  setStatus(last.ready ? "読み取りました。内容を確認してください" : "読み取れなかった項目があります。赤い項目を入力してください", last.ready ? "ok" : "warn");
}

function render() {
  const r = last.receipt;
  if (new URLSearchParams(location.search).has("debug")) {   // 評価スクリプト用に結果を書き出す
    let pre = $("debug");
    if (!pre) { pre = document.createElement("pre"); pre.id = "debug"; pre.hidden = true; document.body.appendChild(pre); }
    pre.textContent = JSON.stringify({ mode: $("mode").textContent, text: lastText, receipt: r });
  }
  $("result").hidden = false; $("output").hidden = false;
  const f = $("form");
  for (const k of ["date", "payee", "total", "invoice_no", "account"]) f.elements[k].value = r[k] ?? "";
  f.elements.tax_override.value = r.tax_override ?? "";
  const tb = $("parts").querySelector("tbody"); tb.replaceChildren();
  const parts = r.tax_parts.length ? r.tax_parts : [{ rate: 10, base: null, tax: null }];
  for (const p of parts) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><select><option value="10">10%</option><option value="8">8%（軽減）</option></select></td>
      <td><input type="number" min="0" step="1"></td><td><input type="number" min="0" step="1"></td>`;
    tr.querySelector("select").value = String(p.rate);
    const [b, t] = tr.querySelectorAll("input"); b.value = p.base ?? ""; t.value = p.tax ?? "";
    tb.appendChild(tr);
  }
  $("taxmode").textContent = { inclusive: "対象額は税込で書かれています（内税）", exclusive: "対象額は税抜で書かれています（外税）" }[r.tax_mode] ?? "内税か外税か判断できませんでした";
  for (const el of f.querySelectorAll("input")) el.classList.remove("bad");
  const ul = $("issues"); ul.replaceChildren();
  const label = { error: "要入力", warn: "要確認", info: "参考" };
  for (const i of r.issues) {
    const li = document.createElement("li"); li.className = i.level;
    li.textContent = `【${label[i.level]}】${i.message}`;
    ul.appendChild(li);
    if (i.level === "error" && f.elements[i.field]) f.elements[i.field].classList.add("bad");
  }
  if (!r.issues.length) { const li = document.createElement("li"); li.textContent = "要入力・要確認の項目はありません"; ul.appendChild(li); }
  if (r.account_reason) { const li = document.createElement("li"); li.className = "info"; li.textContent = `【科目の理由】${r.account_reason}`; ul.appendChild(li); }
  $("ocrtext").textContent = lastText;
  $("fmt").textContent = last.format_verified ? "" : "列の名前と並びは freee の取込サンプルで未確認の仮のものです。";
  const table = $("rows"); table.replaceChildren();
  if (!last.rows.length) { table.textContent = "必須の項目（日付・合計）が入るとCSVを作ります"; return; }
  const cols = Object.keys(last.rows[0]).filter((c) => last.rows.some((row) => row[c] !== ""));
  const head = document.createElement("tr");
  for (const c of cols) { const th = document.createElement("th"); th.textContent = c; head.appendChild(th); }
  table.appendChild(head);
  for (const row of last.rows) {
    const tr = document.createElement("tr");
    for (const c of cols) { const td = document.createElement("td"); td.textContent = row[c]; tr.appendChild(td); }
    table.appendChild(tr);
  }
}

function collectForm() {
  const f = $("form");
  const r = { ...last.receipt };
  for (const k of ["date", "payee", "total", "invoice_no", "account", "tax_override"]) r[k] = f.elements[k].value || null;
  r.tax_parts = [...$("parts").querySelectorAll("tbody tr")].map((tr) => {
    const [b, t] = tr.querySelectorAll("input");
    return { rate: Number(tr.querySelector("select").value), base: b.value || null, tax: t.value || null };
  }).filter((p) => p.base || p.tax);
  r.tax_mode = null;
  return r;
}

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function wire() {
  $("file").addEventListener("change", (e) => e.target.files[0] && handleImage(e.target.files[0]));
  const drop = $("drop");
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault(); drop.classList.remove("over");
    const f = e.dataTransfer.files[0]; if (f) handleImage(f);
  });
  $("run-paste").addEventListener("click", () => {
    $("preview-wrap").hidden = true;
    run($("paste").value, "貼り付けたテキスト");
  });
  $("form").addEventListener("submit", (e) => {
    e.preventDefault();
    last = core.rebuild(collectForm(), ACC, EXP, undefined, last.rows[0]?.["管理番号"] ?? "R-" + Date.now());
    render();
    setStatus(last.ready ? "作り直しました" : "まだ入力が必要な項目があります", last.ready ? "ok" : "warn");
  });
  $("dl-csv").addEventListener("click", () => last?.csv && download("freee_import.csv", "﻿" + last.csv, "text/csv"));
  $("dl-json").addEventListener("click", () => last && download("receipt.json", JSON.stringify(last, null, 2), "application/json"));
  for (const s of cfg.samples) {
    const b = document.createElement("button"); b.className = "secondary"; b.textContent = s.label; b.disabled = true;
    b.addEventListener("click", async () => {
      if (s.image && ocr) {
        await handleImage(await (await fetch(s.image)).blob());
      } else {
        $("preview-wrap").hidden = true;
        run(await (await fetch(s.text)).text(), "サンプル（記録済みのテキスト。OCRは通していません）");
      }
    });
    $("samples").appendChild(b);
  }
}

(async () => {
  wire();
  try {
    setStatus("設定を読み込んでいます…");
    await initConfig();
    document.querySelectorAll("#samples button, #run-paste").forEach((b) => (b.disabled = false));
    setStatus("OCR を準備しています…");
    const hasOcr = await initOcr();
    setStatus(hasOcr ? "準備できました。画像を選んでください" : "OCR の部品がないため、サンプルとテキスト貼り付けだけ使えます", hasOcr ? "ok" : "warn");
    $("file").disabled = !hasOcr;
    // ?sample=1 のようにすると、そのサンプルを開いた状態で表示する（共有用のリンク）
    const q = new URLSearchParams(location.search);
    const n = Number(q.get("sample"));
    if (n >= 1 && n <= cfg.samples.length) $("samples").children[n - 1].click();
    // ?image=samples/... はサイト内の画像だけを読む（評価用）
    const img = q.get("image");
    if (img && hasOcr && /^samples\/[\w\/.-]+\.(png|jpe?g)$/.test(img)) await handleImage(await (await fetch(img)).blob());
  } catch (e) {
    setStatus("読み込みに失敗しました: " + e.message, "warn");
  }
})();
