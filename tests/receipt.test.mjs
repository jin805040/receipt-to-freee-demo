// 中核処理（site/core/receipt.js）のテスト。依存なし: node --test tests/
// テキスト・画像はすべて架空（合成データ）。fixtures/ocr_*.txt はブラウザ内OCRが合成画像から実際に出したテキスト。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  amountsIn, corporateCheckDigitOk, findDate, findInvoiceNo, normalizeLine, processText, rebuild, toTsv,
} from "../site/core/receipt.js";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const ACC = JSON.parse(read("../site/config/accounts.json"));
const EXP = JSON.parse(read("../site/config/export_freee.json"));
const TODAY = "2026-12-01";
const MIXED = read("../site/samples/mixed.txt");
const HANDWRITTEN = read("../site/samples/handwritten.txt");
const TAXI = read("../site/samples/taxi.txt");
const TRUTH = JSON.parse(read("../site/samples/truth.json"));
const run = (t) => processText(t, ACC, EXP, TODAY);

test("表のコピー（タブ区切り）: 見出し＋税率ごとの行、空の列は省く", () => {
  const out = run(MIXED);
  const lines = toTsv(out.rows).trimEnd().split("\n");
  assert.equal(lines.length, 1 + out.rows.length);
  assert.ok(lines[0].split("\t").includes("発生日"));
  assert.ok(lines.every((l) => !l.includes(",") || l.includes("\t")));
  assert.equal(toTsv([{ a: "x\ty", b: "" }]), "a\nx y\n");
});

test("合計の読み違い（含 計）と、お買上商品数の行を合計にしない（架空のレシート）", () => {
  const t = "テスト商店\n登録番号 T1234567890123\n2026/12/3(木) 14:19\nお茶 118\n小 計 ¥714\n外税8%対象額 ¥714\n外税8% ¥57\n含 計 ¥771\n支払 ¥771\nお買上商品数:4\n";
  const r = run(t).receipt;
  assert.equal(r.total, 771);
  assert.equal(r.tax_mode, "exclusive");
  const r2 = run(t.replace("含 計 ¥771\n", "")).receipt;          // 合計の行が無くても個数は拾わない
  assert.notEqual(r2.total, 4);
});

test("AI が改行を消して1行で返しても取り出せる（合成の領収書で Mistral が実際に返した形）", () => {
  const oneLine = "株式会社 サンプルマート 中央店 東京都架空区みなと1-2-3 TEL 03-0000-0000 登録番号 T9999999999999 2026年11月28日(土) 18:42 コピー用紙 ¥550 ボールペン ¥220 お茶 ※ ¥324 小計 ¥1,094 （10%対象 ¥770 内消費税 ¥70） （8%対象 ¥324 内消費税 ¥24） 合計 ¥1,094 お預り ¥2,000 お釣り ¥906 ※は軽減税率対象商品です";
  const r = run(oneLine).receipt;
  assert.equal(r.total, 1094);
  assert.equal(r.date, "2026-11-28");
  assert.equal(r.invoice_no, "T9999999999999");
  assert.deepEqual(r.tax_parts.map((p) => [p.rate, p.base, p.tax]), [[10, 770, 70], [8, 324, 24]]);
  assert.equal(r.tax_mode, "inclusive");
});

test("正規化: 文字間の空白・全角", () => {
  assert.equal(normalizeLine("合 計 ￥1, 094"), "合計¥1094");
  assert.deepEqual(amountsIn("（10%対象  ¥770  内消費税 ¥70）"), [770, 70]);
  assert.deepEqual(amountsIn("TEL 03-0000-0000"), []);
});

test("日付", () => {
  assert.equal(findDate("2026年11月28日(土)"), "2026-11-28");
  assert.equal(findDate("令和8年11月20日"), "2026-11-20");
  assert.equal(findDate("乗車日 26/11/30"), "2026-11-30");
  assert.equal(findDate("2026/13/40"), null);
});

test("登録番号と検査用数字", () => {
  assert.equal(findInvoiceNo("登録番号 T9999999999999"), "T9999999999999");
  assert.equal(findInvoiceNo("登録番号 T 1234-5678-90123"), "T1234567890123");
  assert.ok(corporateCheckDigitOk("T9999999999999"));
  assert.ok(!corporateCheckDigitOk("T1234567890123"));
});

test("8%と10%が混ざったレシート", () => {
  const out = run(MIXED), r = out.receipt;
  assert.equal(r.date, "2026-11-28");
  assert.equal(r.total, 1094);
  assert.ok(r.payee.startsWith("株式会社サンプルマート"));
  assert.equal(r.invoice_no, "T9999999999999");
  assert.equal(r.tax_mode, "inclusive");
  assert.deepEqual(r.tax_parts.map((p) => [p.rate, p.base, p.tax]), [[10, 770, 70], [8, 324, 24]]);
  assert.equal(r.account, "消耗品費");
  assert.ok(out.ready);
  assert.deepEqual(out.rows.map((x) => [x["税区分"], x["金額"]]), [["課対仕入10%", 770], ["課対仕入8%（軽）", 324]]);
  assert.ok(!r.issues.some((i) => i.level === "error" || i.level === "warn"));
});

test("手書き風の領収書（外税）", () => {
  const out = run(HANDWRITTEN), r = out.receipt;
  assert.equal(r.total, 33000);
  assert.equal(r.date, "2026-11-20");
  assert.equal(r.payee, "一般社団法人サンプル研修センター");
  assert.equal(r.tax_mode, "exclusive");
  assert.equal(r.account, "研修費");
  assert.equal(out.rows[0]["金額"], 33000);
  assert.ok(r.issues.some((i) => i.field === "invoice_no" && i.level === "warn"));   // 架空の番号は検査用数字が合わない
});

test("タクシー", () => {
  const r = run(TAXI).receipt;
  assert.equal(r.total, 2860);
  assert.equal(r.payee, "みなと交通");
  assert.equal(r.account, "旅費交通費");
  assert.equal(r.tax_mode, "inclusive");
  assert.ok(r.issues.some((i) => i.field === "invoice_no" && i.level === "info"));
});

test("合計がないとエラー → 人が入力すると作り直せる", () => {
  const out = run("領収書\nサンプル書店\n2026/11/01\n");
  assert.ok(!out.ready);
  assert.deepEqual(out.rows, []);
  const out2 = rebuild({ ...out.receipt, total: "1320" }, ACC, EXP, TODAY);
  assert.ok(out2.ready);
  assert.equal(out2.receipt.account, "新聞図書費");
  assert.equal(out2.rows[0]["金額"], 1320);
});

test("人が直した科目は上書きしない", () => {
  const out = run(TAXI);
  assert.equal(rebuild({ ...out.receipt, account: "会議費" }, ACC, EXP, TODAY).receipt.account, "会議費");
});

test("未来の日付は要確認", () => {
  const r = run(TAXI.replace("26/11/30", "27/01/05")).receipt;
  assert.ok(r.issues.some((i) => i.field === "date" && i.level === "warn"));
});

test("CSV: 見出し行と値のエスケープ", () => {
  const out = run(MIXED);
  const lines = out.csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 3);
  assert.ok(lines[0].startsWith("収支区分,管理番号,発生日"));
});

test("OCR の読み違いの補正", () => {
  assert.deepEqual(amountsIn(normalizeLine(String.raw`お預り         \2.000`)), [2000]);
  assert.deepEqual(amountsIn(normalizeLine(String.raw`小計         \].094`)), [1094]);
  assert.deepEqual(amountsIn(normalizeLine(String.raw`合計          \1 094`)), [1094]);
  assert.equal(normalizeLine(String.raw`(1096対象 *770 内消費税 \70)`), "(10%対象¥770内消費税¥70)");
  assert.ok(normalizeLine(String.raw`( 896対象 \324 内消費税 \24)`).includes("8%対象¥324"));
  assert.ok(normalizeLine("2026年11月28日(土) 18.42").includes("18.42"));
  assert.equal(findInvoiceNo("登録番号 19999999999999"), "T9999999999999");
  assert.equal(findInvoiceNo("富録番号 「9999999999999"), "T9999999999999");
});

// 調整に使った実際のOCR出力（独立した精度評価ではない。回帰テスト）
for (const t of TRUTH) {
  const stem = t.image.replace(/\.\w+$/, "");
  test(`実際のOCR出力: ${t.image}`, () => {
    const r = run(read(`./fixtures/ocr_${stem}.txt`)).receipt;
    for (const k of ["date", "total", "invoice_no", "account", "tax_mode"]) assert.equal(r[k], t[k], k);
    assert.deepEqual(r.tax_parts.map((p) => [p.rate, p.base, p.tax]), t.tax_parts);
  });
}

test("品名に OCR のくずれと登録番号の行を入れない", () => {
  const r = run(read("./fixtures/ocr_mixed_photo.txt")).receipt;
  assert.deepEqual(r.items, ["コピー用紙", "ボールペン", "お茶"]);
});

test("チェーン店のレシート（店名と支店名が別の行・日付に空白・外税）", () => {
  const t = ["さんぷるまーと", "架空駅西口店", "TEL00-0000-0000", "領収証", "登録番号 T9999999999999",
    "レジ0001 2026/11/ 2(月) 10:00", "ブレンドコーヒー 118※", "小 計 ¥118", "外税 8%対象額 ¥118", "外税 8% ¥9", "合 計 ¥127"].join("\n");
  const r = run(t).receipt;
  assert.equal(r.date, "2026-11-02");
  assert.equal(r.payee, "さんぷるまーと 架空駅西口店");
  assert.equal(r.total, 127);
  assert.equal(r.tax_mode, "exclusive");
  assert.deepEqual(r.tax_parts.map((p) => [p.rate, p.base, p.tax]), [[8, 118, 9]]);
  assert.notEqual(r.account, "旅費交通費");   // 支店名の「駅」で交通費にしない
});
