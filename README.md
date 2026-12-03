# 領収書の画像 → freee 取込CSV（P05）

**自主開発・合成データによる検証。** 実在の企業・顧客のデータは使っていません。

領収書やレシートの画像をブラウザで選ぶと、次の流れで freee の取引インポート用CSVを作ります。
1. 日付・支払先・合計・税率ごとの内訳・登録番号を読み取る
2. 項目を検査し、勘定科目の候補を付ける
3. 人が確認・修正したうえでCSVにする

**サーバーはありません。** すべて閲覧者のブラウザの中で動くので、画像はどこにも送られません。GitHub Pages などの静的サイトに置くだけで、だれでも試せます。

## 処理の流れ

| 段階 | 処理 | 使う技術 |
|---|---|---|
| 読み取り | 画像の下処理（拡大・グレースケール化・コントラスト調整）→ 文字認識 | Tesseract.js 7.0.0（WebAssembly）＋ tessdata_fast の日本語データ |
| 抽出 | OCR の読み違いの補正（`\2.000`→2,000、`1096対象`→10%対象 など）→ 日付・合計・内訳・登録番号・支払先 | `site/core/receipt.js`（依存なし。ルールのみ） |
| 検査 | 合計と内訳の照合、税額の計算チェック、日付の範囲、登録番号の検査用数字 | 同上 |
| 科目 | 支払先と品目のキーワード辞書（`site/config/accounts.json`） | 同上 |
| 出力 | 確認画面で直す → freee 取込CSV・JSON | 同上 |

- LLM は使っていません（D-011）
- `core/receipt.js` は ES モジュールなので、ブラウザでも Node でも動きます。後で作る LINE の受付（Cloudflare Workers の予定）でも同じものを使います（`docs/design.md`）

## 動かし方（ローカル）

```powershell
node --test                                     # 中核処理のテスト（依存なし）
uv run python -m http.server 8765 --bind 127.0.0.1 --directory site
# ブラウザで http://127.0.0.1:8765/ を開く（?sample=1〜6 でサンプルを開いた状態になる）
node scripts/eval_browser.mjs holdout           # ブラウザ内OCRの評価（Edge が必要。サーバーを起動しておく）
uv sync; uv run python scripts/make_samples.py  # 合成の領収書画像を作り直す（Pillow・Noto Sans JP）
```

## 評価
`docs/evaluation.md` を参照してください。調整に使っていない合成画像12枚で、項目ごとの正解率は 81%、全項目が正解だったのは 4/12 枚です。**読み取った結果は、必ず人が確認してから使ってください。**

## 未確認・制限
- freee 取込CSVの列名・並び・税区分の表記は**未確認の仮のもの**です（`site/config/export_freee.json` の `verified: false`）
- 本物のレシート・手書き・感熱紙での精度は測っていません
- 使っているソフトウェアのライセンスは `site/THIRD_PARTY_NOTICES.txt` にあります
