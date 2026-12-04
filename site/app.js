// 画像 → 読み取り部品（readers/）→ ルール処理（core/receipt.js）→ 確認・修正 → freee 取込CSV。
// 読み取り部品だけを差し替えられる: ブラウザ内OCR（送信なし）／画像を読めるAI（中継サーバーに送信。設定したときだけ）
import * as core from "./core/receipt.js";
import { createTesseractReader } from "./readers/tesseract.js";
import { createVlmReaders } from "./readers/vlm.js";

const cfg = window.APP_CONFIG;
const $ = (id) => document.getElementById(id);
let ACC = null, EXP = null;   // 勘定科目の辞書と CSV の形式（config/*.json）
const readers = [];   // 使える読み取り部品
let reader = null;    // 選ばれている読み取り部品
let last = null;       // 直近の結果（JSON）
let lastText = "";

function setStatus(msg, cls = "") {
  $("status").textContent = msg;
  $("status").className = cls;
}

async function initConfig() {
  ACC = await (await fetch("config/accounts.json")).json();
  EXP = await (await fetch("config/export_freee.json")).json();
  const names = [...new Set([...ACC.rules.map((r) => r.account), ACC.default_account])].sort();
  for (const a of names) {
    const o = document.createElement("option"); o.value = a; $("accounts").appendChild(o);
  }
}

// 読み取り部品を準備する。使えたものだけを選択肢に出す（1つだけなら選択肢は出さない）
async function initReaders() {
  const onProgress = (p) => { $("progress").hidden = false; $("progress").value = p; };
  const cands = [createTesseractReader(cfg.tesseract)];
  // ローカルでの試験だけ ?vlm=http://127.0.0.1:8787 で中継サーバーを指定できる（公開ページでは無効）
  const vlmParam = new URLSearchParams(location.search).get("vlm");
  if (vlmParam && ["127.0.0.1", "localhost"].includes(location.hostname) && /^http:\/\/127\.0\.0\.1:\d+(\/api)?$/.test(vlmParam)) {
    cfg.vlm = { ...cfg.vlm, endpoint: vlmParam };
  }
  for (const r of cands) {
    try { if (await r.init(onProgress)) readers.push(r); } catch (e) { console.warn(r.id, e); }
  }
  // 画像を読めるAI（使えるときは先頭＝既定。2026-12-04 ユーザー決定）
  try { if (cfg.vlm?.endpoint) readers.unshift(...await createVlmReaders(cfg.vlm)); } catch (e) { console.warn("vlm", e); }
  const sel = $("reader");
  for (const r of readers) {
    const o = document.createElement("option"); o.value = r.id; o.textContent = r.label; sel.appendChild(o);
  }
  const want = new URLSearchParams(location.search).get("reader");
  // 既定は先頭（AI が使えれば Mistral、無ければブラウザ内OCR）
  reader = readers.find((r) => r.id === want) ?? readers[0] ?? null;
  if (reader) sel.value = reader.id;
  $("reader-row").hidden = readers.length < 2;
  sel.addEventListener("change", () => { reader = readers.find((r) => r.id === sel.value); showSendNotice(); });
  showSendNotice();
  return readers.length > 0;
}

// 画像を外に送る読み取り部品のときは、送ることをはっきり表示する
function showSendNotice() {
  $("send-notice").hidden = !reader?.sendsImage;
  if (reader?.sendsImage) {
    $("send-notice").textContent = "この方式では、画像を中継サーバー経由で読み取りAIの提供元（Cloudflare Workers AI）に送信します（保存はしません）。"
      + `画像を読めるAIは、どのモデルも合わせて1人1日${reader.perIpDaily ?? 3}回までです。個人情報が写っている画像は使わないでください。`;
  }
  // 選んだ方式に合わせて、送信の有無と処理の流れの説明を変える（送る方式なのに「送信しません」と出さない）
  $("badge-send").textContent = reader?.sendsImage
    ? "選んだ方式では、画像を中継サーバー経由で読み取りAIに送信します（保存はしません）"
    : "画像はこのブラウザの中だけで処理し、どこにも送信しません";
  $("flow").textContent = reader?.sendsImage
    ? "処理の流れ: 画像を読めるAI（Cloudflare Workers AI）で文字に書き起こし → ルールで項目を抽出・検査（JavaScript）→ 辞書で勘定科目を推定 → CSV。AI は文字の書き起こしだけに使い、項目の判断はルールで行います。"
    : "処理の流れ: ブラウザ内OCR（Tesseract.js）→ ルールで項目を抽出・検査（JavaScript）→ 辞書で勘定科目を推定 → CSV。LLM は使っていません。";
}

async function handleImage(file) {
  if (!reader) { setStatus("読み取り部品が使えません。テキストの貼り付けを使ってください", "warn"); return; }
  $("preview").src = URL.createObjectURL(file);
  $("preview-wrap").hidden = false;
  setStatus(reader.sendsImage ? "画像を送って読み取っています…" : "文字を読み取っています（ブラウザ内で処理中。初回は日本語データの読み込みに時間がかかります）…");
  const t0 = performance.now();
  let out;
  try {
    out = await reader.read(file);
  } catch (e) {
    $("progress").hidden = true;
    setStatus("読み取りに失敗しました: " + e.message, "warn");
    return;
  }
  $("progress").hidden = true;
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  const left = out.remaining != null ? `・本日の残り${out.remaining}回` : "";
  run(out.text, `実際の読み取り（${reader.label}${out.model ? "・" + out.model : ""}・${sec}秒${left}）`);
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
  $("copy-tsv").addEventListener("click", async () => {
    const tsv = last?.rows?.length ? core.toTsv(last.rows) : "";
    if (!tsv) { setStatus("コピーする行がありません（日付・合計を入れてください）", "warn"); return; }
    try { await navigator.clipboard.writeText(tsv); }
    catch {                                                      // 古いブラウザ・権限がない場合の代わり
      const ta = Object.assign(document.createElement("textarea"), { value: tsv });
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    setStatus(`表をコピーしました（${last.rows.length}行＋見出し）。Excel やスプレッドシートに貼り付けてください`, "ok");
  });
  $("dl-csv").addEventListener("click", () => last?.csv && download("freee_import.csv", "﻿" + last.csv, "text/csv"));
  $("dl-json").addEventListener("click", () => last && download("receipt.json", JSON.stringify(last, null, 2), "application/json"));
}

(async () => {
  wire();
  try {
    setStatus("設定を読み込んでいます…");
    await initConfig();
    $("run-paste").disabled = false;
    setStatus("読み取りの準備をしています…");
    const hasOcr = await initReaders();
    setStatus(hasOcr ? "準備できました。画像を選んでください" : "読み取り部品がないため、テキスト貼り付けだけ使えます", hasOcr ? "ok" : "warn");
    $("file").disabled = !hasOcr;
    const q = new URLSearchParams(location.search);
    // ?image=samples/... はサイト内の画像だけを読む（評価用。画面にボタンは出さない）
    const img = q.get("image");
    if (img && hasOcr && /^samples\/[\w\/.-]+\.(png|jpe?g)$/.test(img)) await handleImage(await (await fetch(img)).blob());
  } catch (e) {
    setStatus("読み込みに失敗しました: " + e.message, "warn");
  }
})();
