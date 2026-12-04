# 領収書の画像 → freee 取込CSV（P05）

**自主開発・合成データによる検証。** 実在の企業・顧客のデータは使っていません（読み取り方式の比較には開発者本人のレシート1枚も使いましたが、画像と結果は公開していません）。

領収書やレシートの画像をブラウザで選ぶと、次の流れで freee の取引インポート用CSVを作ります。
1. 日付・支払先・合計・税率ごとの内訳・登録番号を読み取る
2. 項目を検査し、勘定科目の候補を付ける
3. 人が確認・修正したうえでCSVにする

## 2つの公開形態

| 形態 | URL | 読み取り | 画像の送信 |
|---|---|---|---|
| Cloudflare Workers 版（v0.2.0〜） | `https://receipt-to-freee.jin805040.workers.dev` | **画像を読めるAI（既定）**か、ブラウザ内OCRを選べる | AI を選んだときだけ中継サーバー経由で Cloudflare Workers AI に送る（保存しない・学習に使われない） |
| GitHub Pages 版 | https://jin805040.github.io/receipt-to-freee-demo/ | ブラウザ内OCRのみ | 送らない |

LINE 版（準備中）: LINE で写真を送ると、読み取った日付・支払先・合計などを返信します（`worker/src/line.js`）。

結果は、確認画面で直したあと **表をコピー（Excel・スプレッドシートに貼り付け）**・**freee 取込CSV**・JSON で出せます。

同じ `site/` を使います。ページは `api/health` が答えたときだけ AI の選択肢を出すので、中継サーバーのない GitHub Pages では自動でブラウザ内OCRだけになります。

## 処理の流れ（読み取りの部品だけを差し替える）

| 段階 | 処理 | 使う技術 |
|---|---|---|
| 読み取り（AI） | 画像を縮小して中継サーバーへ → 文字にそのまま書き起こす | Cloudflare Workers AI の Mistral Small 3.1 24B（既定）か Qwen3.8 27B を選べる（どちらも Apache-2.0）。中継サーバーは `worker/` |
| 読み取り（ブラウザ内） | 画像の下処理 → 文字認識 | Tesseract.js 7.0.0（WebAssembly）＋ tessdata_fast の日本語データ |
| 抽出 | 読み違いの補正 → 日付・合計・内訳・登録番号・支払先 | `site/core/receipt.js`（依存なし。ルールのみ）。どちらの読み取りでも共通 |
| 検査 | 合計と内訳の照合、税額の計算チェック、日付の範囲、登録番号の検査用数字 | 同上 |
| 科目 | 支払先と品目のキーワード辞書（`site/config/accounts.json`） | 同上 |
| 出力 | 確認画面で直す → freee 取込CSV・JSON | 同上 |

- AI は文字の書き起こしだけに使い、項目の判断・検査・科目はルールで行います
- 公開デモを止めないための制限（中継サーバー）: 1人1日 AI 合わせて3回・全体で1日60回・ロボット対策（Cloudflare Turnstile）・画像サイズの上限・停止スイッチ。詳細は `docs/vlm-operations.md`

## 動かし方（ローカル）

```powershell
node --test tests/*.test.mjs                      # 中核処理と中継サーバーのテスト
cd worker; npm ci; cd ..
powershell -File scripts/dev_local.ps1            # 画面＋中継サーバーを http://127.0.0.1:8790/ で動かす（Cloudflare へのログインが必要。デプロイはしない）
uv run python -m http.server 8765 --bind 127.0.0.1 --directory site   # ブラウザ内OCRだけの版（GitHub Pages と同じ）
node scripts/eval_browser.mjs holdout             # ブラウザ内OCRの評価（Edge が必要。上のサーバーを起動しておく）
```

## 作り方（手順書）
同じデモを自分で作るための手順書を `docs/build-guide/` に置いています。
- `BUILD_WITH_CLAUDE.md`: Claude Code に読み込ませて、ステップ順に作らせるための指示書
- `手順書_レシートAI読み取りデモ.docx`: 手順ごとに「目的・やること・なぜそうするか・確認・つまずきやすい点」を解説した Word 版（`scripts/make_guide_docx.js` で作成）

## 評価
`docs/evaluation.md` を参照してください。
- 実物のレシート1枚: 画像を読めるAI（Mistral Small 3.1・Qwen3.8 27B・Llama 4 Scout）はどれも6項目すべて正解、ブラウザ内OCR は 2/6、小型の Moondream 3.1（9B）は 2/6。**1枚だけなので精度の判断には足りません**
- 合成画像12枚（ブラウザ内OCR）: 項目ごとの正解率 83%・全項目正解 5/12

**読み取った結果は、必ず人が確認してから使ってください。**

## 未確認・制限
- freee 取込CSVの列名・並び・税区分の表記は**未確認の仮のもの**です（`site/config/export_freee.json` の `verified: false`）
- AI の使用量は合成画像1枚でだけ測りました（Mistral 43・Qwen 95 Neurons）。上限に達した日は、ブラウザ内OCR を案内します
- 使っているソフトウェアのライセンスは `site/THIRD_PARTY_NOTICES.txt` にあります
