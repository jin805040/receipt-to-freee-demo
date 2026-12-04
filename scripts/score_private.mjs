// eval/private/ の読み取り結果を正解と比べて表にする（実物のレシート。結果は eval/private/summary.json。どちらも Git に入れない）
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";

const dir = "eval/private";
const F = ["date", "payee", "total", "invoice_no", "tax_mode", "tax_parts"];
const truths = readdirSync(dir).filter((f) => f.endsWith("_truth.json"));
const rows = {};
for (const tf of truths) {
  const stem = tf.replace("_truth.json", "");
  const t = JSON.parse(readFileSync(`${dir}/${tf}`, "utf8"));
  for (const f of readdirSync(dir).filter((x) => x.startsWith(stem + "_") && x.endsWith(".json") && !x.endsWith("_truth.json") && !/_(variants|mock)\.json$/.test(x))) {
    const reader = f.slice(stem.length + 1, -5);
    const d = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
    const r = d.receipt;
    const got = { ...r, tax_parts: (r.tax_parts ?? []).map((p) => [p.rate, p.base, p.tax]) };
    const ok = {
      date: got.date === t.date,
      payee: (got.payee ?? "").includes(t.payee),                  // 店名を含めば正解（支店名付きも可）
      total: got.total === t.total,
      invoice_no: got.invoice_no === t.invoice_no,
      tax_mode: got.tax_mode === t.tax_mode,
      tax_parts: JSON.stringify(got.tax_parts) === JSON.stringify(t.tax_parts),
    };
    const sec = Number((d.mode.match(/([\d.]+)秒/) ?? [])[1]);
    (rows[reader] ??= []).push({ stem, ok, sec });
  }
}
const summary = Object.entries(rows).map(([reader, list]) => {
  const n = list.length, fields = list.flatMap((x) => F.map((f) => x.ok[f]));
  return { reader, images: n, field_accuracy: fields.filter(Boolean).length / fields.length,
    all_correct: list.filter((x) => F.every((f) => x.ok[f])).length,
    by_field: Object.fromEntries(F.map((f) => [f, list.filter((x) => x.ok[f]).length / n])),
    avg_sec: +(list.reduce((a, x) => a + (x.sec || 0), 0) / n).toFixed(1) };
}).sort((a, b) => b.field_accuracy - a.field_accuracy);
writeFileSync(`${dir}/summary.json`, JSON.stringify({ date: new Date().toISOString(), summary }, null, 2));
console.log("読み取り部品".padEnd(14), "枚数", "項目正解率", "全項目正解", "平均秒", F.join(" "));
for (const s of summary) {
  console.log(s.reader.padEnd(14), String(s.images).padStart(3), (s.field_accuracy * 100).toFixed(0).padStart(8) + "%",
    `${s.all_correct}/${s.images}`.padStart(9), String(s.avg_sec).padStart(6), F.map((f) => (s.by_field[f] * 100).toFixed(0) + "%").join(" "));
}
