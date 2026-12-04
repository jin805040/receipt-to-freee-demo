// P05 中核: 領収書の OCR テキスト → 項目 → 検査 → 勘定科目 → freee 取込CSV。
// 依存なしの ES モジュール。ブラウザ・Node（テスト）・Cloudflare Workers（LINE 受付の予定）で同じものを使う。
// ルールだけで処理し、LLM は使わない（D-011）。

// ───────── 正規化 ─────────
const NA = "[^\\x00-\\x7F]";
const RE_SP_NA_NA = new RegExp(`(?<=${NA})[ \\t]+(?=${NA})`, "gu");
const RE_SP_NA_NUM = new RegExp(`(?<=${NA})[ \\t]+(?=[0-9¥])`, "gu");
const RE_SP_NUM_NA = new RegExp(`(?<=[0-9])[ \\t]+(?=${NA})`, "gu");
const MONEY_CHARS = { "]": "1", "|": "1", l: "1", I: "1", o: "0", O: "0" };

function fixMoney(raw) {
  // 「¥1 094」「¥2.000」「¥].094」→「¥1094」「¥2000」「¥1094」。桁区切りが3桁ずつのときだけ数字をつなぐ
  const tail = /[ \t]$/.test(raw) ? " " : "";
  const tok = raw.trim().replace(/[\]|lIoO]/g, (c) => MONEY_CHARS[c]);
  if (/^\d{1,3}(?:[.,\s]{1,2}\d{3})+$/.test(tok)) return "¥" + tok.replace(/[.,\s]/g, "") + tail;
  const head = tok.match(/^\d+/);
  return "¥" + (head ? head[0] : tok) + tail;
}

function fixRates(s) {
  // 税の行で「%」が「6」「96」「9%」に化けたもの（1096対象・896対象・106 など）を 10%・8% に戻す
  if (!/対象|税|軽減/.test(s)) return s;
  return s.replace(/(?<![\d¥,.])(10|8)(?:9?6|9?%|0%)(?![\d,])/g, "$1%");
}

export function normalizeLine(line) {
  let s = line.normalize("NFKC");
  s = s.replaceAll("\\", "¥");                    // 円記号がバックスラッシュになることがある
  s = s.replace(/[*＊](?=\d)/g, "¥");             // 円記号が * になることがある
  s = fixRates(s);
  s = s.replace(/¥[ \t]*([0-9\]|lIoO][0-9\]|lIoO., \t]*)/g, (_, g) => fixMoney(g));
  s = s.replace(RE_SP_NA_NA, "");                 // 「領 収 書」→「領収書」
  s = s.replace(RE_SP_NA_NUM, "");
  s = s.replace(RE_SP_NUM_NA, "");
  s = s.replace(/(?<=\d)[ \t]*,[ \t]*(?=\d{3}\b)/g, ",");
  s = s.replace(/¥[ \t]+(?=\d)/g, "¥");
  return s.trim();
}

// AI が改行を消して1行にまとめて返すことがある（Mistral で実際に発生）。¥ の金額が3つ以上ある長い行は、
// 金額の後ろと、登録番号・TEL・日付・税率の括弧の前で分け直す
function splitRunOn(line) {
  if ((line.match(/[¥￥]/g) ?? []).length < 3) return [line];
  return line
    .replace(/([¥￥][\d,]+)[)）]?[ \t　]+/g, (m, amt) => (m.trimEnd().endsWith("）") || m.trimEnd().endsWith(")") ? m.trimEnd() : amt) + "\n")
    .replace(/[ \t　]+(?=(登録番号|TEL|20\d{2}年|[（(]\d{1,2}[%％]))/g, "\n")
    .split("\n");
}

export const normalizeText = (text) => text.split(/\r?\n/).flatMap(splitRunOn).map(normalizeLine).filter(Boolean);

export function amountsIn(line) {
  // 行の中の金額（パーセント・日付・時刻・電話番号・登録番号は除く）
  const s = line
    .replace(/\d+(?:\.\d+)?%/g, " ")
    .replace(/\d{2,4}[/.\-年]\d{1,2}[/.\-月]\d{1,2}日?/g, " ")
    .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, " ")
    .replace(/\d{2,4}-\d{2,4}-\d{3,4}/g, " ")
    .replace(/T\d{13}/g, " ");
  return [...s.matchAll(/(?<![\d.])¥?(\d{1,3}(?:,\d{3})+|\d+)(?![\d%.])/g)].map((m) => Number(m[1].replaceAll(",", "")));
}

function isoDate(y, m, d) {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const ERA = { 令和: 2018, 平成: 1988 };
const DATE_PATTERNS = [
  [/(20\d{2})[年/.\-][ \t]*(\d{1,2})[月/.\-][ \t]*(\d{1,2})/, (m) => [+m[1], +m[2], +m[3]]],   // 「2026/12/ 3」のような空き埋めも
  [/(令和|平成)(元|\d{1,2})年(\d{1,2})月(\d{1,2})日/, (m) => [ERA[m[1]] + (m[2] === "元" ? 1 : +m[2]), +m[3], +m[4]]],
  [/\bR(\d{1,2})[./](\d{1,2})[./](\d{1,2})/, (m) => [2018 + +m[1], +m[2], +m[3]]],
  [/(?<!\d)(\d{2})\/(\d{1,2})\/(\d{1,2})(?!\d)/, (m) => [2000 + +m[1], +m[2], +m[3]]],
];

export function findDate(line) {
  for (const [re, conv] of DATE_PATTERNS) {
    const m = line.match(re);
    if (m) {
      const d = isoDate(...conv(m));
      if (d) return d;
    }
  }
  return null;
}

export function findInvoiceNo(line) {
  // 適格請求書発行事業者の登録番号（T＋13桁）。OCR で T が「1」「「」「丁」などに崩れても「番号」の行なら拾う
  const m = line.match(/T[ \t\-]*((?:\d[ \t\-]*){13})(?!\d)/);
  if (m) {
    const digits = m[1].replace(/\D/g, "");
    return digits.length === 13 ? "T" + digits : null;
  }
  if (/録番号|登録番|番号/.test(line)) {
    const i = line.indexOf("番号");
    let digits = (i >= 0 ? line.slice(i + 2) : line).replace(/\D/g, "");
    if (digits.length === 14 && digits[0] === "1") digits = digits.slice(1);
    if (digits.length === 13) return "T" + digits;
  }
  return null;
}

export function corporateCheckDigitOk(invoiceNo) {
  // 法人番号の検査用数字（先頭1桁）。個人事業者の登録番号には当てはまらない場合がある
  const d = invoiceNo.replace(/^T/, "");
  if (!/^\d{13}$/.test(d)) return false;
  let total = 0;
  [...d.slice(1)].reverse().forEach((ch, i) => { total += Number(ch) * ((i + 1) % 2 === 1 ? 1 : 2); });
  return Number(d[0]) === 9 - (total % 9);
}

// ───────── 抽出 ─────────
const TITLE = /^(領収[書証]|レシート|お?買上げ?明細|RECEIPT)$/i;
const SKIP = /(様|御中|ありがとう|またのご|ご来店|TEL|電話|FAX|〒|http|www|但し|但|上記|登録番号|担当|レジ|No\.?\d|#\d)/i;
const ORG = /(株式会社|有限会社|合同会社|合資会社|\(株\)|\(有\)|商店|商会|店$|店\s|堂|屋|ストア|マート|薬局|書店|ホテル|旅館|タクシー|交通|食堂|カフェ|珈琲|郵便局|事務所|センター|クリニック|サービス)/;
const ADDRESS = /(都|道|府|県).{0,6}(市|区|町|村)|丁目|\d+-\d+/;
// 「含計」「台計」は「合計」の読み違い（AI・OCR とも実物のレシートで発生）
const TOTAL_KEYS = ["総合計", "合計", "含計", "台計", "お買上", "お買い上げ", "領収金額", "ご請求", "お支払", "支払金額", "金額"];
// 「お買上商品数:4」「点数 3」のような個数の行を合計にしない
const TOTAL_NG = ["小計", "対象", "税", "お預", "預り", "釣", "点数", "商品数", "個数", "買上点", "割引"];
const has = (l, keys) => keys.some((k) => l.includes(k));

export function emptyReceipt() {
  return { date: null, payee: null, total: null, tax_parts: [], tax_mode: null, invoice_no: null, items: [],
    account: null, account_reason: null, tax_override: null, issues: [], source_text: "" };
}

export function parseText(text) {
  const lines = normalizeText(text);
  const r = emptyReceipt();
  r.source_text = text;
  for (const l of lines) {
    r.date ??= findDate(l);
    r.invoice_no ??= findInvoiceNo(l);
  }
  r.total = findTotal(lines);
  r.tax_parts = findTaxParts(lines);
  r.payee = findPayee(lines);
  r.items = findItems(lines);
  return r;
}

const MISREAD_TOTAL = ["含計", "台計"];

function findTotal(lines) {
  // ¥ の付いた金額（お預り・お釣りの行は除く）。見出しがない場合はこの最大を合計とする
  const cands = lines.filter((l) => l.includes("¥") && !has(l, ["お預", "預り", "釣"])).flatMap(amountsIn);
  const maxYen = cands.length ? Math.max(...cands) : null;
  for (const key of TOTAL_KEYS) {
    for (const [i, l] of lines.entries()) {
      if (l.includes(key) && !has(l, TOTAL_NG)) {
        let nums = amountsIn(l);
        if (!nums.length && i + 1 < lines.length) nums = amountsIn(lines[i + 1]);   // 「合計」と金額が別の行
        if (!nums.length) continue;
        // 読み違いの見出しは金額も崩れていることが多い。小計などより小さければ使わない（合計は小計以上のはず）
        if (MISREAD_TOTAL.includes(key) && maxYen !== null && nums.at(-1) < maxYen) continue;
        return nums.at(-1);
      }
    }
  }
  return maxYen;
}

function findTaxParts(lines) {
  const parts = new Map();
  let lastRate = null;
  let pendingBase = null;      // 「税抜金額 ¥30,000」のように税率の前に税抜額だけ書かれた場合
  for (const l of lines) {
    if (l.includes("税抜") && !/(10|8)\s*%/.test(l)) {
      const nums = amountsIn(l);
      if (nums.length) pendingBase = nums.at(-1);
      continue;
    }
    let rate = null;
    const m = l.match(/(10|8)\s*%/);
    if (m) rate = Number(m[1]);
    else if (l.includes("軽減")) rate = 8;
    if (rate === null) {
      // 「(内消費税 ¥100)」のように税率が前の行にある場合
      if (lastRate && l.includes("税") && !has(l, ["合計", "小計"])) {
        const nums = amountsIn(l);
        if (nums.length && parts.get(lastRate).tax === null) parts.get(lastRate).tax = nums.at(-1);
      }
      continue;
    }
    if (!parts.has(rate)) parts.set(rate, { rate, base: null, tax: null });
    const p = parts.get(rate);
    lastRate = rate;
    const nums = amountsIn(l);
    if (!nums.length) continue;
    if (l.includes("対象")) {
      p.base = nums[0];
      if (l.split("対象").slice(1).join("対象").includes("税") && nums.length >= 2) p.tax = nums.at(-1);
    } else if (l.includes("税")) {
      p.tax = nums.at(-1);
      if (p.base === null && pendingBase !== null) { p.base = pendingBase; pendingBase = null; }
    }
  }
  return [...parts.values()].sort((a, b) => b.rate - a.rate).filter((p) => p.base !== null || p.tax !== null);
}

function findPayee(lines) {
  const ok = (l) => !(TITLE.test(l) || SKIP.test(l) || findDate(l) || (amountsIn(l).length && l.includes("¥")));
  const clean = (l) => l.replace(/\s{2,}/g, " ").replace(/^[ 　:：]+|[ 　:：]+$/g, "");
  const org = lines.map((l, i) => [i, l]).filter(([, l]) => ORG.test(l) && ok(l) && !ADDRESS.test(l));
  // 手書き風の領収書: 「上記正に領収いたしました」の後に発行者が来る
  const after = lines.findIndex((l) => l.includes("領収いたしました") || l.includes("領収しました"));
  if (after >= 0) {
    const later = org.filter(([i]) => i > after);
    if (later.length) return clean(later[0][1]);
  }
  if (org.length) {
    const [i, l] = org[0];
    // チェーン店: 1行目に店名（会社の表記なし）、2行目に「○○駅南店」のような支店名
    const prev = i > 0 ? lines[i - 1] : null;
    if (/店$/.test(l) && !/(株式会社|有限会社|合同会社|\(株\)|\(有\))/.test(l) && l.length <= 12
        && prev && ok(prev) && !ADDRESS.test(prev) && !/\d/.test(prev) && prev.length >= 2) {
      return clean(prev + " " + l);
    }
    return clean(l);
  }
  for (const l of lines.slice(0, 5)) if (ok(l) && !ADDRESS.test(l) && l.length >= 2) return clean(l);
  return null;
}

function findItems(lines) {
  const out = [];
  for (const l of lines) {
    if (has(l, ["合計", "小計", "対象", "税", "お預", "預り", "釣", "登録番号", "録番号"])) continue;
    if (findDate(l) || findInvoiceNo(l) || TITLE.test(l)) continue;
    if (amountsIn(l).length && /[^\d\s¥,*.\-]/.test(l)) {
      // 金額の記号から後ろは OCR のくずれ（「¥っ50」など）を含むので品名に入れない
      const name = l.replace(/[ \t]*¥.*$/, "").replace(/[¥\d,\s*※軽]+$/, "").trim();
      if (name && !ADDRESS.test(name) && !SKIP.test(name)) out.push(name);
    }
  }
  for (const l of lines) {                         // 但し書き（「但 お品代として」）
    const m = l.match(/^但し?[ :：]?(.+?)(として)?$/);
    if (m && !out.includes(m[1])) out.push(m[1]);
  }
  return out.slice(0, 20);
}

// ───────── 検査 ─────────
const yen = (n) => n.toLocaleString("ja-JP");
const todayIso = () => { const d = new Date(); return isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
const daysBetween = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;

export function check(r, today = todayIso()) {
  r.issues = [];
  const add = (level, field, message) => r.issues.push({ level, field, message });
  if (r.total === null) add("error", "total", "合計金額が読み取れませんでした。入力してください");
  else if (r.total <= 0) add("error", "total", "合計金額が0以下です");

  if (r.date === null) add("error", "date", "日付が読み取れませんでした。入力してください");
  else if (r.date > today) add("warn", "date", "日付が未来になっています。読み取りの誤りがないか確認してください");
  else if (daysBetween(r.date, today) > 400) add("warn", "date", "1年以上前の日付です。年の読み取りを確認してください");

  if (!r.payee) add("warn", "payee", "支払先（発行者）が読み取れませんでした");
  checkTax(r, add);
  if (r.invoice_no === null) add("info", "invoice_no", "登録番号（T＋13桁）が見つかりません。仕入税額控除の要件を確認してください");
  else if (!corporateCheckDigitOk(r.invoice_no)) add("warn", "invoice_no", "登録番号の検査用数字が法人番号の規則と合いません（個人事業者の番号なら問題ない場合があります）。読み取りを確認してください");
  return r;
}

function checkTax(r, add) {
  const parts = r.tax_parts;
  if (!parts.length) { add("warn", "tax_parts", "税率ごとの内訳が見つかりません。税区分を確認してください"); r.tax_mode = null; return; }
  if (r.total === null) return;
  const bases = parts.reduce((s, p) => s + (p.base ?? 0), 0);
  const taxes = parts.reduce((s, p) => s + (p.tax ?? 0), 0);
  const allBase = parts.every((p) => p.base !== null);
  if (allBase && bases === r.total) r.tax_mode = "inclusive";
  else if (allBase && bases + taxes === r.total) r.tax_mode = "exclusive";
  else if (parts.length === 1 && parts[0].base === null) { r.tax_mode = "inclusive"; parts[0].base = r.total; }  // 「内消費税 ¥xx」だけ
  else { r.tax_mode = null; add("warn", "tax_parts", `税率ごとの金額の合計（${yen(bases)}円）が合計金額（${yen(r.total)}円）と合いません`); return; }
  for (const p of parts) {
    if (p.tax === null || p.base === null) continue;
    const expect = r.tax_mode === "inclusive" ? (p.base * p.rate) / (100 + p.rate) : (p.base * p.rate) / 100;
    if (Math.abs(p.tax - expect) > 1) add("warn", "tax_parts", `${p.rate}%の税額 ${yen(p.tax)}円 が計算値（約${yen(Math.round(expect))}円）と合いません`);
  }
}

// ───────── 勘定科目 ─────────
export function guessAccount(r, cfg) {
  // r.account が空のときだけ推定する（人が直した科目は上書きしない）
  const text = [r.payee ?? "", ...r.items].join(" ");
  let rule = null, hit = null;
  for (const ru of cfg.rules) { hit = ru.keywords.find((k) => text.includes(k)); if (hit) { rule = ru; break; } }
  if (r.account) {
    if (rule?.note && rule.account === r.account) r.issues.push({ level: "info", field: "account", message: rule.note });
    return r;
  }
  if (rule) {
    r.account = rule.account;
    r.account_reason = `「${hit}」を含むため`;
    r.tax_override = rule.tax ?? null;
    if (rule.note) r.issues.push({ level: "info", field: "account", message: rule.note });
  } else {
    r.account = cfg.default_account;
    r.account_reason = "辞書に当てはまる語がないため既定の科目";
    r.issues.push({ level: "warn", field: "account", message: "勘定科目を辞書で決められませんでした。選んでください" });
  }
  return r;
}

const taxLabel = (rate, cfg, override) => (override ? cfg.tax_labels[override] : cfg.tax_labels[String(rate)] ?? cfg.tax_labels["10"]);

// ───────── freee 取込CSV（形式は未確認・config/export_freee.json） ─────────
const fmtDate = (iso, f) => { const [y, m, d] = iso.split("-"); return f.replace("%Y", y).replace("%m", m).replace("%d", d); };

export function freeeRows(r, acc, exp, ref = "") {
  // 1枚の領収書を税率ごとの行に分ける（8%と10%が混ざる場合は2行）
  if (r.total === null || r.date === null) return [];
  const lines = [];
  if (r.tax_override || !r.tax_parts.length || r.tax_mode === null) {
    lines.push([r.total, null, taxLabel(10, acc, r.tax_override)]);
  } else {
    for (const p of r.tax_parts) {
      const gross = r.tax_mode === "inclusive" ? p.base : (p.base ?? 0) + (p.tax ?? 0);
      lines.push([gross ?? 0, p.tax, taxLabel(p.rate, acc)]);
    }
  }
  const common = { direction: "支出", ref, date: fmtDate(r.date, exp.date_format), payee: r.payee ?? "",
    account: r.account ?? acc.default_account, description: r.items.length ? r.items.slice(0, 3).join(" / ") : "領収書",
    payment_account: exp.payment_account };
  return lines.map(([amount, taxAmount, tax]) => {
    const v = { ...common, amount, tax, tax_amount: taxAmount ?? "" };
    return Object.fromEntries(exp.columns.map(([col, key]) => [col, key ? v[key] ?? "" : ""]));
  });
}

export function toCsv(rows, exp) {
  const q = (v) => { const s = String(v ?? ""); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  const cols = exp.columns.map(([c]) => c);
  return [cols, ...rows.map((row) => cols.map((c) => row[c]))].map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
}

// Excel・Google スプレッドシートにそのまま貼れるタブ区切り（空の列は省く。セル内のタブ・改行は空白にする）
export function toTsv(rows) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]).filter((c) => rows.some((row) => row[c] !== "" && row[c] != null));
  const cell = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
  return [cols, ...rows.map((row) => cols.map((c) => row[c]))].map((r) => r.map(cell).join("\t")).join("\n") + "\n";
}

// ───────── 入口 ─────────
function finish(r, acc, exp, today, ref) {
  check(r, today);
  guessAccount(r, acc);
  const rows = freeeRows(r, acc, exp, ref);
  return { receipt: r, rows, csv: rows.length ? toCsv(rows, exp) : "", ready: !r.issues.some((i) => i.level === "error"), format_verified: Boolean(exp.verified) };
}

export const processText = (text, acc, exp, today, ref = "") => finish(parseText(text), acc, exp, today, ref);

const toInt = (v) => { if (v === null || v === undefined || v === "") return null; const n = Number(String(v).replace(/[,¥\s]/g, "")); return Number.isInteger(n) ? n : null; };

export function fromDict(d) {
  // 確認画面で人が直した値から Receipt を作り直す
  return { ...emptyReceipt(), date: d.date || null, payee: d.payee || null, total: toInt(d.total), tax_mode: d.tax_mode || null,
    invoice_no: d.invoice_no || null, items: [...(d.items ?? [])], account: d.account || null, account_reason: d.account_reason || null,
    tax_override: d.tax_override || null, source_text: d.source_text ?? "",
    tax_parts: (d.tax_parts ?? []).map((p) => ({ rate: Number(p.rate), base: toInt(p.base), tax: toInt(p.tax) })) };
}

export const rebuild = (d, acc, exp, today, ref = "") => finish(fromDict(d), acc, exp, today, ref);
