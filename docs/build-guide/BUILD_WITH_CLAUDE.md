# 構築指示書（Claude Code 用）: レシート画像 → AI 読み取り → 会計ソフト取込CSV ＋ LINE 返信 デモ

> この文書は Claude Code（または同等のコーディング AI）に読み込ませて、ゼロから同じデモを作らせるための指示書です。
> 使い方: 空のフォルダで Claude Code を起動し、「`BUILD_WITH_CLAUDE.md` を読んで、ステップ 0 から順に進めて。各ステップの最後の確認が通るまで次に進まないで。⛔ の付いた操作は私に確認してから」と伝える。
> 人向けの解説は同じフォルダの Word 版（`手順書_レシートAI読み取りデモ.docx`）を参照。

---

## あなた（AI）への基本ルール

1. **ステップ順に進める。** 各ステップの「完了条件」をすべて満たしたら、結果を短く報告して次へ進む。満たせないときは止まって原因を報告する
2. **⛔ の操作は必ず人間の承認を得てから行う**: 公開（`wrangler deploy`）、GitHub への push、外部サービスのアカウント作成・設定変更、秘密の値の登録、課金が発生しうる設定
3. **秘密の値（API キー・トークン・シークレット）を画面・ログ・会話に表示しない。** 存在と長さだけを確かめる（例: `TOKEN=172文字`）。JSON として読めないファイルのエラーメッセージにも値が出ることがあるので、秘密のファイルを JSON パーサに直接渡してエラーを表示しない。伏せ字にしてから形を確認する
4. **秘密の値はリポジトリの外**（例: `%USERPROFILE%\.receipt-demo-secrets\secrets.json` や `~/.receipt-demo-secrets/secrets.json`）に置き、`wrangler deploy --secrets-file` か `wrangler secret bulk` で登録する。`.dev.vars`・`.env` も Git に入れない
5. **実物のレシート画像（個人情報を含む）は Git・公開物に入れない。** `site/samples/private/` と `eval/private/` を `.gitignore` に入れ、静的配信からも `site/.assetsignore` で除外する
6. **測っていない数値を「実績」として書かない。** 未実施の確認は「未実施」と書く
7. 依存パッケージは、公開から2週間以上たった版を固定（exact）で入れ、ライセンスを確認する
8. コミットの説明は短い1行にする
9. Windows の PowerShell 5.1 で `.ps1` を実行する場合、日本語を含む `.ps1` は UTF-8（BOM 付き）で保存する

---

## 完成形（作るもの）

```
[利用者]
  ├─ Web（https://<APP>.<SUBDOMAIN>.workers.dev）
  │    画像を選ぶ → 読み取り方式を選ぶ
  │      ├─ 画像を読めるAI（既定）→ POST /api/read（Turnstile のトークン付き）
  │      └─ ブラウザ内OCR（Tesseract.js・送信なし・回数無制限）
  │    → ルールで項目を取り出す（core/receipt.js）→ 確認・修正 → 表をコピー / CSV / JSON
  └─ LINE（公式アカウント）
       写真を送る → LINE が POST /api/line（署名付き）→ AI で書き起こし → 同じルール → 返信
                                    │
                       [Cloudflare Worker（1つ）]
                         ├─ 静的ファイル（site/）
                         ├─ /api/health・/api/read・/api/line
                         ├─ KV（回数の記録・LINE のモデル選択）
                         └─ Workers AI（Mistral Small 3.1 既定・Qwen3.8 27B 選択可）
```

設計の要点（変えないこと）:
- **AI は「文字の書き起こし」だけ**に使う。日付・合計・税率ごとの内訳・登録番号・勘定科目の判断と検査は**ルール（決まった処理）**で行う。AI の出力をそのまま結果にしない
- **読み取り部品だけを差し替えられる形**にする（Tesseract・AI 各モデルが同じ形 `{ id, label, sendsImage, init(), read(file) → { text, model?, remaining? } }`）
- 画面・中継サーバー・LINE 受付を **1つの Cloudflare Worker** で出す（独自ドメイン不要・CORS 不要）
- 全部 **無料枠**（Cloudflare Free・Workers AI 1日 10,000 Neurons・LINE コミュニケーションプランで返信のみ）。超過時は課金でなくエラーで止まる設定にする

---

## ステップ 0: 前提の確認

人間に用意してもらうもの（無ければ止まって依頼する）:
- Node.js 20 以上、Git、（任意）Python 3
- Cloudflare アカウント（無料・カード不要）
- （LINE を使う場合）LINE アカウント
- （公開する場合）GitHub アカウント

フォルダ構成を作る:
```
site/            画面（静的ファイル）
  core/receipt.js   ルール（依存なし ES モジュール。ブラウザ・Node・Worker 共通）
  config/accounts.json      勘定科目の辞書
  config/export_freee.json  CSV の列定義
  readers/tesseract.js      読み取り部品（ブラウザ内OCR）
  readers/vlm.js            読み取り部品（AI・中継サーバー経由）
  vendor/tesseract/         Tesseract.js の公式配布物（改変せず同梱）
  index.html app.js app-config.js style.css privacy.html THIRD_PARTY_NOTICES.txt .assetsignore
worker/          Cloudflare Worker
  src/index.js     入口（/api/health・/api/read・/api/line・静的ファイル）
  src/providers.js 読み取りAIの差し替え口
  src/line.js      LINE の受付・返信
  wrangler.toml  package.json
tests/           node --test のテスト
scripts/         ローカル実行・評価・スクリーンショット
docs/            設計・評価・運用
```

完了条件: `node -v`・`git --version` が通る。フォルダができている。`git init` 済み、`.gitignore` に `node_modules/ .wrangler/ .dev.vars .env* site/samples/private/ eval/private/` がある。

---

## ステップ 1: ルール（core/receipt.js）とテスト

**依存なしの ES モジュール**で、次の関数を作る:

| 関数 | 役割 |
|---|---|
| `normalizeLine(line)` | NFKC 正規化。`\`→`¥`、数字前の `*`→`¥`、`¥1 094`/`¥1.094`→`¥1094`（3桁区切りのときだけ）、税の行で `1096`/`896`→`10%`/`8%`、日本語の文字間の空白を詰める |
| `amountsIn(line)` | 行内の金額を配列で返す。% ・日付・時刻・電話番号・`T`＋13桁は除く |
| `findDate(line)` | `2026年12月3日`・`2026/12/ 3`（空白可）・令和/平成・`R8.12.3`・`26/12/3` → `YYYY-MM-DD` |
| `findInvoiceNo(line)` | 登録番号 `T`＋13桁（区切りや「番号」の行での崩れも拾う） |
| `parseText(text)` | 上を使って `{date, payee, total, tax_parts:[{rate,base,tax}], invoice_no, items}` |
| `check(r, today)` | 検査して `issues:[{level:error|warn|info, field, message}]` を付ける。内訳の合計と合計金額を照合して `tax_mode`（`inclusive` 内税 / `exclusive` 外税）を決める |
| `guessAccount(r, cfg)` | 支払先・品名のキーワード辞書で勘定科目と理由を付ける |
| `freeeRows` `toCsv` `toTsv` | 税率ごとの行 → 会計ソフト取込 CSV（列は `config/export_freee.json`）・タブ区切り（Excel 貼り付け用） |
| `processText(text, acc, exp, today, ref)` / `rebuild(dict, …)` | 入口（読み取り結果から／画面で直した値から） |

**合計の取り方（実物で起きた誤りへの対策。必ず入れる）**:
- 見出しの優先順: `総合計 > 合計 > 含計・台計（合計の読み違い）> お買上 > 領収金額 > ご請求 > お支払 > 支払金額 > 金額`
- 合計にしない行: `小計 対象 税 お預 預り 釣 点数 商品数 個数 買上点 割引` を含む行（**「お買上商品数:4」を合計にしない**）
- 読み違いの見出し（含計・台計）から拾った金額が、他の ¥ の金額の最大より小さいときは使わない（崩れた金額対策）
- 見出しが無いときは ¥ の付いた金額の最大（お預り・お釣りの行は除く）

**1行にまとまった書き起こしへの備え**: AI が改行を消して全体を1行で返すことがある。`¥` の金額が3つ以上ある行は、金額の後ろと「登録番号・TEL・20XX年・（10%」の前で行を分け直してから処理する（テストに1行の例を入れる）。

**支払先**: 社名・店名の語（株式会社・店・ストア…）を含む行。チェーン店で「店名」の次の行が「○○店」なら連結（例: `まいばすけっと 北千住駅南店`）。住所・電話・「様」の行は除く。

**品名（CSV の備考）**: 金額の行から品名だけを取る（`¥` 以降は削る）。登録番号の行は除く。

**勘定科目の辞書の注意**: 「駅」で交通費にしない（支店名に「駅」が入るため）。

テスト（`tests/receipt.test.mjs`。合成または架空のレシート文字列だけを使う）:
- 正規化・日付・登録番号（検査用数字）
- 8% と 10% が混ざったレシート（内税）、外税のレシート
- 「含 計 ¥771」と「お買上商品数:4」がある架空のレシートで合計が 771・外税になる。合計の行を消しても 4 にならない
- タブ区切りの行数・空の列の省略

完了条件: `node --test tests/*.test.mjs` がすべて成功。

---

## ステップ 2: 画面（ブラウザ内OCR だけで動く版）

- `index.html`: 「1. 画像を選ぶ」（読み取り方式の選択・送信の注意書き・Turnstile の置き場 `<div id="turnstile-box">`・ファイル選択とドロップ・テキスト貼り付け）、「2. 確認して直す」（画像・各項目のフォーム・税率ごとの内訳の表・確認が必要な点）、「3. 出力」（表をコピー・CSV・JSON）。フッターにプライバシーポリシーとライセンスへのリンク
- `readers/tesseract.js`: Tesseract.js 7 を**サイト内の部品だけ**で読み込む（`workerPath`・`corePath`・`langPath` を `vendor/` に向ける。CDN は使わない）。前処理は長辺約1800px・グレースケール・コントラスト 1.4
- `app.js`: 読み取り部品を準備し、使えたものだけを選択肢に出す（1つなら隠す）。`?reader=` で選択、`?image=samples/...` で評価用画像を読む、`?debug=1` で結果 JSON を `#debug` に出す
- 送信しない方式のときだけ「画像はどこにも送信しません」と表示し、送る方式を選んだら表示と処理の流れの説明を切り替える（**送るのに「送信しません」と出さない**）
- 「表をコピー」: `toTsv` の結果を `navigator.clipboard.writeText`（失敗したら textarea＋`execCommand("copy")`）
- Tesseract.js・tesseract.js-core・日本語データ（tessdata_fast）のライセンス文を `THIRD_PARTY_NOTICES.txt` にまとめる

完了条件: `python -m http.server 8765 --directory site`（または任意の静的サーバー）で開き、合成の領収書画像を選ぶと項目が出て CSV がダウンロードできる。PC と幅 390px で横にはみ出さない。

---

## ステップ 3: Cloudflare Worker（画面＋中継サーバー）

`worker/package.json` に `wrangler` を開発用依存として固定版で入れる。`npx wrangler login`（ブラウザで承認。人間の操作）。

`wrangler.toml`（値は例）:
```toml
name = "<APP>"
main = "src/index.js"
compatibility_date = "<今日の日付>"

[assets]
directory = "../site"
binding = "ASSETS"
run_worker_first = ["/api/*"]

[ai]
binding = "AI"

[vars]
PROVIDER = "cf-mistral"          # 既定の読み取りAI
ALLOWED_PROVIDERS = "cf-qwen"    # 画面・LINE で選べる追加のAI
ALLOWED_ORIGINS = ""             # 同じURLの画面は常に許可。別の場所の画面だけ書く
PER_IP_DAILY = "3"               # 1人1日（AI 全モデル合算）
GLOBAL_DAILY = "60"              # 全体の1日上限（無料枠に収める）
MAX_IMAGE_BYTES = "1500000"
ENABLED = "true"                 # 停止スイッチ
TURNSTILE_SITE_KEY = ""          # ステップ 5 で入れる（公開してよい値）
ALLOW_NO_TURNSTILE = "false"     # ローカル試験だけ --var で true にする
LINE_PER_USER_DAILY = "3"
WEB_URL = "https://<APP>.<SUBDOMAIN>.workers.dev"

[[kv_namespaces]]
binding = "COUNTER"
id = "<ステップ 5 で作る KV の ID>"
```

`src/providers.js`:
- 共通の指示文（日本語）: 「日本のレシート。上から1行ずつそのまま書き起こす。**レシートの1行ごとに必ず改行し、複数の行を1行にまとめない**。¥・カンマ・%・※ もそのまま。読めない文字は ? にする。説明は付けない」（Mistral は改行の指示が無いと、画像によって全体を1行にまとめて返した）
- Workers AI の呼び出し: `env.AI.run(model, { messages:[{role:"user", content:[{type:"text",text:指示文},{type:"image_url",image_url:{url:"data:image/jpeg;base64,…"}}]}], max_tokens:4096, temperature:0 })`。応答は `out.response ?? out.choices[0].message.content`
- 登録: `cf-mistral` = `@cf/mistralai/mistral-small-3.1-24b-instruct`、`cf-qwen` = `@cf/qwen/qwen3.8-27b`。各 `label` を付ける
- `selectable(env)` = 既定を先頭に `ALLOWED_PROVIDERS` を続けた一覧（存在するものだけ）
- **モデル ID は `npx wrangler ai models list --json` で実在を確認**してから書く（カタログは変わる）

`src/index.js`:
- `/api/*` 以外は `env.ASSETS.fetch(req)`
- `GET /api/health` → `{ ok, enabled, provider, perIpDaily, providers:[{id,label}], turnstileSiteKey }`
- `POST /api/read`（FormData: `image`・`token`・`model`）: 送信元の確認（同じURL＋ALLOWED_ORIGINS）→ 停止スイッチ → サイズ・形式（jpeg/png/webp）→ `model` が一覧に無ければ 400 → Turnstile の検証（`challenges.cloudflare.com/turnstile/v0/siteverify`）→ 回数（KV。キー `日付:ip:<IP>`・`日付:all`、2日で消える、**日付は UTC**＝無料枠のリセットに合わせる）→ AI → `{ text, model, remaining }`
- 状態コード: 403（送信元・Turnstile）・503（停止中）・413・415・400・429（上限。ブラウザ内OCR へ案内する文）・502（AI のエラー）
- **画像・書き起こしをログに出さない**

`site/readers/vlm.js`: `createVlmReaders(cfg)` が `/api/health` を読み、使えるAIごとの読み取り部品の配列を返す（中継サーバーが無い・止まっていれば空＝AI は選択肢に出ない）。送る前に長辺1600px・JPEG 品質0.85に縮小。Turnstile は `render=explicit` で読み込み、`execution:"execute"`、読み取りのたびに `reset`→`execute`→`getResponse` を待つ（最大60秒）。

**注意（実際に起きた不具合）**: Turnstile の置き場の要素を `id="turnstile"` にすると `window.turnstile` がその要素を指し、「読み込み済み」と誤判定する。置き場は `turnstile-box` にし、`typeof window.turnstile?.render === "function"` で判定する。

`site/.assetsignore`: `samples/private` を除外。

テスト（`tests/worker.test.mjs`。AI は mock、KV はメモリ）: 許可した送信元・許可しない送信元・回数（1人・全体）・停止スイッチ・サイズ・形式・Turnstile 無し・同じURLの /api/read・モデルの選択と一覧外 400・回数の合算。

ローカル実行（デプロイしない）:
```
npx wrangler dev --ip 127.0.0.1 --port 8790 --var ALLOW_NO_TURNSTILE:true --var TURNSTILE_SITE_KEY: --var PER_IP_DAILY:500
```
Turnstile を含めて試すときは公式のテスト用キー（サイトキー `1x00000000000000000000AA`・秘密鍵 `1x0000000000000000000000000000000AA`、必ず通る）を `--var` で渡す。

完了条件: テストがすべて成功。`http://127.0.0.1:8790/` で AI が既定の選択肢になり、合成画像を読める。`/samples/private/…` が 404。`npx wrangler deploy --dry-run` が成功。

---

## ステップ 4: 精度の確認（評価）

- 合成画像（自作。Noto Sans JP などで描いた架空の領収書。まっすぐ版と、傾き・影・ぼかし版）と正解 JSON を用意し、ルールの**調整用**と**未使用（実力測定用）**に分ける
- `scripts/` に Edge/Chrome をヘッドレスで操作して `?image=…&debug=1` を読み、項目ごとの正誤を集計するスクリプトを作る
- 実物のレシートは**本人の許可を得たものだけ**、`site/samples/private/` に置き、結果は `eval/private/`（どちらも Git 対象外）
- 読み取り部品ごとに同じルールで採点して比べる（AI 各モデル・Tesseract）。**AI の書き起こしは正しいのにルールで誤る**ケースがあるので、書き起こした文字も保存して原因を切り分ける

完了条件: 調整用・未使用の正解率と、読み取り部品ごとの比較表を `docs/evaluation.md` に記録（枚数も書く。少ない枚数では断定しない）。

---

## ステップ 5: ⛔ 公開（Cloudflare）

人間の承認を得てから:
1. サブドメインの確認: `GET /accounts/{account_id}/workers/subdomain`（未設定なら人間と名前を決める。本名・メールと分かる名前は避ける）
2. KV を作る: `npx wrangler kv namespace create COUNTER` → `wrangler.toml` に ID
3. Turnstile のウィジェットを作る（ダッシュボード、または API `POST /accounts/{id}/challenges/widgets`、`domains:["<APP>.<SUBDOMAIN>.workers.dev"]`, `mode:"managed"`）。**サイトキー**は `TURNSTILE_SITE_KEY` に、**秘密鍵**はリポジトリ外の秘密ファイルに（表示しない）
4. 秘密ファイルの形（JSON）: `{"TURNSTILE_SECRET":"…","LINE_CHANNEL_SECRET":"…","LINE_CHANNEL_ACCESS_TOKEN":"…"}`
5. `npx wrangler deploy --secrets-file <秘密ファイル>`（以後、コードだけの更新は `npx wrangler deploy`。秘密は残る）
6. 公開URLで確認: 画面・`/api/health`・private が 404・トークン無しの送信が 403・他サイトからが 403・**画面ありのブラウザ**で AI 読み取り（ヘッドレスは Turnstile に止められるのが正常）・1人の上限で 429

完了条件: 上の確認をすべて記録。

---

## ステップ 6: ⛔ LINE で受付・返信

人間の操作（AI はできない）:
1. LINE公式アカウントを作る（コミュニケーションプラン・月額0円）
2. LINE Official Account Manager で Messaging API を有効化（チャネルが作られる）
3. LINE Developers でチャネルシークレットとチャネルアクセストークン（長期）を発行し、**秘密ファイルに書く**（会話に貼らない）
4. Webhook URL `https://<APP>.<SUBDOMAIN>.workers.dev/api/line`・Webhook の利用 オン・応答メッセージ（自動応答）オフ

`src/line.js`:
- 署名の検証: `X-Line-Signature` = base64(HMAC-SHA256(チャネルシークレット, 受け取った本文そのまま))。一致しなければ 401、秘密が無ければ 503
- **すぐ 200 を返し、処理は `ctx.waitUntil`** で続ける（返信トークンは1分以内）
- 友だち追加・文字のメッセージ → 使い方（写真を送る・保存しない・1日3回・個人情報を送らない・プライバシーポリシーの URL・Web 版の URL・モデルの変え方）
- 「qwen」「mistral」（カタカナ・ひらがな可）→ 利用者ごとのモデルを KV（`pref:line:<userId>`・30日）に保存。「モデル」→ 今の設定
- 画像 → 回数（`line:<userId>`。全体の上限は Web と共通）→ 読み込み中の表示 `POST /v2/bot/chat/loading/start`（`loadingSeconds` は 5〜60 の5刻み）→ 画像を `GET https://api-data.line.me/v2/bot/message/{id}/content` → AI → `processText` → 返信 `POST https://api.line.me/v2/bot/message/reply`
- 返信の文面は**決まったテンプレート**（AI に文章を作らせない）: 日付・支払先・合計・登録番号・勘定科目（候補）・税率ごとの内訳・確認が必要な点（最大5件）・使ったモデルと残り回数・読み直し方・Web 版の URL
- **返信（Reply API）だけ使う**（無料メッセージの通数に数えない）。プッシュは使わない
- ルールと設定 JSON を Worker から import する: `import ACC from "../../site/config/accounts.json" with { type: "json" }`

`site/privacy.html`（LINE公式アカウントAPI利用規約 5条4項で必要）: 受け取る情報・使い道・外部送信（Workers AI への委託・学習に使われない）・保存しないもの／保存するもの（回数2日・モデル選択30日）・お願い（個人情報を送らない・結果を確認する）・問い合わせ先。

テスト（`tests/line.test.mjs`。`globalThis.fetch` を偽物にして LINE に送らない）: 署名不正 401・未設定 503・写真→返信の中身・利用者ごとの上限・文字に使い方・モデル切り替え（利用者ごと・一覧外は不可）。

完了条件: テスト成功 → ⛔ 秘密の登録（`npx wrangler secret bulk <秘密ファイル>`）→ LINE の Webhook 疎通試験（`POST /v2/bot/channel/webhook/test`）が 200 → 人間がスマホで写真を送り、返信を確認。

---

## ステップ 7: ⛔ GitHub への公開と版の管理

- 版ごとに「テスト → 凍結（ファイル一覧の SHA-256 とまとめのハッシュを記録）→ 人間の承認 → 公開 → push」
- タグ（`v0.2.0` など）で、どの版を公開したか分かるようにする
- README: 何をするか・構成・制限・評価（枚数つき）・未確認の点・ライセンス文書の場所
- 他の人がコードを再利用できるようにするなら、リポジトリに LICENSE ファイル（例: MIT）を置く（人間が決める）

---

## 運用

| やること | 方法 |
|---|---|
| AI だけ止める | `ENABLED = "false"` で再公開（ブラウザ内OCR は使える） |
| 全部止める | `npx wrangler delete` |
| 使用量を見る | Cloudflare ダッシュボード → Workers AI → 利用状況 |
| 上限を変える | `PER_IP_DAILY`・`GLOBAL_DAILY`・`LINE_PER_USER_DAILY` を変えて再公開 |
| モデルを替える | `providers.js` に追加 → 実物と合成で採点 → `PROVIDER`/`ALLOWED_PROVIDERS` |
| 秘密が漏れたら | 発行元で再発行 → 秘密ファイルを更新 → `wrangler secret bulk` |
| 規約の見直し | 3か月ごとに Workers AI のデータの扱い・料金、LINE の料金・規約を確認 |

## 費用の目安（2026-12 時点の公式情報。変わることがある）
- Cloudflare Workers（Free）: 1日10万リクエスト。静的ファイルは無料・無制限。KV 書き込み 1日1,000
- Workers AI: 1日 10,000 Neurons 無料。合成画像1枚の実測で Mistral 約43・Qwen 約95 Neurons
- Turnstile: 無料
- LINE: コミュニケーションプラン 月額0円。返信は通数に数えない
