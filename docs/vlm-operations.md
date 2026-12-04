# 画像を読めるAI（VLM）版の公開と運営（設計・2026-12-04 時点では未デプロイ）

## 1. 構成（読み取り部品だけを差し替える）

```
[閲覧者のブラウザ]  GitHub Pages（静的ページ）
   │  読み取り方式を選ぶ
   ├─ ブラウザ内OCR（Tesseract.js）……… 画像は送らない・回数制限なし（既定）
   └─ 画像を読めるAI ──画像(縮小JPEG)＋Turnstileの確認──▶ [中継サーバー: Cloudflare Workers]
                                                          │ 許可したページか・ロボットでないか・回数・サイズ・停止スイッチ
                                                          ▼
                                                     [読み取りAIの API]（提供元は比較して決める）
                                                          │ 書き起こした文字だけを返す
   ◀───────────────────── 文字 ──────────────────────────┘
   ルール処理（core/receipt.js）で日付・合計・内訳などを取り出す（どの方式でも共通）
```

- コード: `site/readers/tesseract.js`・`site/readers/vlm.js`（同じ形 `init / read`）、中継サーバー `worker/src/index.js`、提供元の差し替え口 `worker/src/providers.js`
- 公開中の版（v0.1.0）は `vlm.endpoint` が空なので、画像を読めるAIの選択肢は出ない（送信なしのまま）

### 方式A（2026-12-04 ユーザー決定）: 画面と中継サーバーを1つの Worker で出す
- 公開URL（予定）: `https://receipt-to-freee.<サブドメイン>.workers.dev`。画面は `site/` の静的ファイル（Workers の静的アセット）、中継サーバーは同じURLの `/api/health`・`/api/read`。独自ドメインは使わない（購入＝課金のため）
- 同じURLなので、送ってよいページ（CORS）は自動で自分自身だけになる。`ALLOWED_ORIGINS` はローカル試験用だけ
- ページは `api/health` が答えたときだけ「画像を読めるAI」を選択肢に出す。同じ `site/` を GitHub Pages に置いた場合は `api/` が無いので自動で使わない（送信なしのまま）。選んだ方式に合わせて「送信しません」の表示と処理の流れの説明を切り替える
- Turnstile のサイトキー（公開してよい値）は `TURNSTILE_SITE_KEY` で設定し、`/api/health` からページに渡す。秘密鍵は `TURNSTILE_SECRET`（秘密の環境変数）
- 実物のレシート `site/samples/private/` は `site/.assetsignore` で載せない（wrangler dev で 404 を確認）
- ローカルの確認（2026-12-04・デプロイなし）: `wrangler dev` で画面と `/api` を1つのURLで配信し、Edge（ヘッドレス）で実物のレシートをファイル選択で読み取り → Qwen3.8 で6項目すべて正解（8.3秒）。Tesseract を選んだ場合もそのまま動く。1人1日の回数上限（5回）を超えた送信が 429 で止まることも確認した

### LINE での受付・返信（2026-12-04 追加・LINE 側の設定は未実施）
- 入口: `POST /api/line`（LINE の Webhook）。`X-Line-Signature`（チャネルシークレットの HMAC-SHA256）を確かめ、すぐ 200 を返し、処理は `waitUntil` で続ける（返信トークンは1分以内）
- 流れ: 画像を LINE から取得（api-data.line.me）→ 既定の読み取りAI（Mistral）→ `site/core/receipt.js` で項目を取り出す → Reply API で結果（日付・支払先・合計・登録番号・科目・税率ごとの内訳・要確認）と Web 版の URL を返信。文字のメッセージ・友だち追加には使い方とプライバシーポリシーの URL を返す
- 回数: LINE の利用者 ID ごとに1日3回（`LINE_PER_USER_DAILY`）。全体の1日上限は Web 版と共通
- 費用: 返信（Reply API）は無料メッセージの通数に数えないので、コミュニケーションプラン（月額0円）のままで使える。プッシュ通知は使わない
- 秘密の値: `LINE_CHANNEL_SECRET`・`LINE_CHANNEL_ACCESS_TOKEN`（無いと /api/line は 503）。Turnstile の秘密鍵と同じファイルに入れ、`wrangler deploy --secrets-file` で登録する
- LINE の規約で必要なこと: プライバシーポリシー（`site/privacy.html`）をいつでも見られるようにする・利用者の同意・秘匿性の高い情報を取得しない
- ユーザーの操作が必要: LINE公式アカウントの作成 → Messaging API を有効化 → チャネルシークレットとチャネルアクセストークン（長期）を発行 → Webhook URL に `https://receipt-to-freee.jin805040.workers.dev/api/line` を設定・「Webhook の利用」をオン・「応答メッセージ」（自動応答）をオフ

## 2. 公開デモを止めないための制限（多くの公開デモと同じ考え方）

| 制限 | 既定値 | 目的 |
|---|---|---|
| 送ってよいページ（CORS） | 公開URLだけ | 他サイトからの流用を防ぐ |
| ロボット対策（Cloudflare Turnstile・無料） | 必須 | 機械的な大量送信を防ぐ |
| 1人（IPアドレス）1日の回数 | 3回（AI 全モデル合算。2026-12-04 ユーザー指示） | 一人に使い切られないように |
| 全体の1日の上限 | 60回（00:00 UTC で戻る） | Workers AI の無料枠（1日 10,000 Neurons）に収める。合成画像1枚の実測: Mistral 43・Qwen 95・Llama 4 49 Neurons |
| 読み取りAI | 既定 Mistral Small 3.1、Qwen3.8 27B を選択可（`PROVIDER`・`ALLOWED_PROVIDERS`） | 一覧にないモデルの指定は 400 |
| 画像サイズ | 1.5MB まで（ページ側で長辺1600pxに縮小） | 費用と通信量を抑える |
| 停止スイッチ | `ENABLED=false` | 異常時にすぐ止める（ブラウザ内OCRは使える） |
| 提供元の利用上限 | 提供元の管理画面で月額の上限を設定 | 最悪でも上限額で止まる |

- 上限に達したら、画面に理由を出してブラウザ内OCRへ案内する
- 回数は Workers KV で数える。厳密な同時制御はできないため上限は「おおよそ」（必要なら Durable Objects に替える）

## 3. 費用の見積もり（実測前）
- Cloudflare Workers・KV・Turnstile: 無料枠（Workers は1日10万リクエスト）。カード登録は不要（公式で要確認）
- 読み取りAI: Workers AI の Qwen3.8 27B（Apache-2.0・学習に使わない・保持しない＝2026-12-04 公式ページで確認）。Free プランのままなので超過しても課金されずエラーになるだけ。全体の上限は 40回/日

## 4. デプロイの手順（それぞれユーザーの承認が必要）
1. 提供元の決定（精度・費用・規約: 入力を学習に使わないか、商用・公開デモで使えるか）→ ライセンス台帳に記録
2. 提供元のアカウントと API キーの作成（カード登録や課金が要る場合は別に承認）
3. Cloudflare アカウントの作成、Workers・KV・Turnstile の設定（wrangler の導入はライセンス審査のあと）
4. API キーと Turnstile の秘密鍵を Workers の秘密の環境変数に登録（ページ・Git には入れない）
5. 中継サーバーをデプロイし、`/health` と回数制限を公開URLで確認
6. `site/app-config.js` の `vlm.endpoint`・`turnstileSiteKey` を設定した版を凍結 → GitHub と Pages の公開の承認

方式Aでの手順（それぞれユーザーの承認が必要）:
1. アカウントの workers.dev サブドメインを確認（未設定なら名前をユーザーと決める。本名・メールと分かる名前は避ける）
2. KV（`wrangler kv namespace create COUNTER`）と Turnstile のウィジェット（許可するホスト名＝公開URL）を作り、`wrangler.toml` に KV の ID・`TURNSTILE_SITE_KEY` を入れ、`ALLOW_NO_TURNSTILE="false"` にする
3. `wrangler secret put TURNSTILE_SECRET`（Workers AI はバインディングなので API キー不要）
4. 版を凍結（ハッシュ）→ 承認 → `wrangler deploy` → 公開URLで画面・`/api/health`・回数上限・停止スイッチ・private が 404 であることを確認
5. GitHub への push は別に承認を得る

## 5. 運営
| 項目 | やること |
|---|---|
| 監視 | Workers の分析画面（リクエスト数・エラー率）、提供元の利用量画面を週1回見る。上限到達の多さで値を見直す |
| 通知 | 提供元の利用額アラート（設定できる場合）、Cloudflare のメール通知 |
| 異常時 | 停止スイッチ `ENABLED=false` → 原因調査 → 再開。費用の急増・不正利用・提供元の障害が対象 |
| 鍵の管理 | API キーは中継サーバーの秘密の環境変数だけに置く。漏れた疑いがあれば提供元で無効化して作り直す |
| 個人情報 | 画像と書き起こしは保存・記録しない。画面に「送信します」と表示し、個人情報の写った画像を使わないよう案内 |
| 規約の見直し | 提供元の規約・料金の変更を3か月ごとに確認し、台帳を更新 |
| 停止の判断 | 費用が上限を超え続ける・不正利用が止まらない場合は、VLM 方式を外してブラウザ内OCRだけに戻す |

## 6. 提供元の候補（2026-12-04 の調査。公式ページ・検索による。台帳での審査は未実施）
| 順 | 候補 | 無料 | カード | 学習に使うか | 備考 |
|---|---|---|---|---|---|
| 1 | Cloudflare Workers AI（qwen3.8-27b・llama-4-scout・gemma-3-12b） | 1日 10,000 Neurons（qwen 約50枚・scout 約125枚）。超えると課金されず止まる | 不要 | 使わない（通常は保持もしない） | 中継と同じ基盤。日本語レシートの精度は未確認。2026-07 に「一部モデルは有料プランが必要」との告知があり、対象モデルは要確認 |
| 2 | Groq（qwen3.8-27b・Preview） | あり（中身は未確認） | 不要（公式で未確認） | 規約で禁止 | Preview は評価用 |
| 3 | Alibaba qwen-vl-ocr（国際版） | 100万トークン・90日 | 必要 | 同意なしでは使わない（30日保持） | 有料でも最安（約$0.0002/枚） |
| 4 | Azure Document Intelligence（レシート専用） | 月500ページ | 必要 | 未確認 | 税率別内訳を返す専用モデル |
| 参考 | Claude Haiku 5.5 / Sonnet 5.5 | なし | 必要 | 既定で使わない | 約$0.0004 / $0.008 per 枚 |
- 対象外: Gemini（ユーザー指定）、GitHub Models（2026-07 に提供終了）、OpenRouter の無料版・NVIDIA NIM（処理者や学習の扱いが不明確で、実物のレシートには不向き）、Z.ai（米国の輸出規制リスト掲載の提供元）
- 差し替え口は `worker/src/providers.js`（`cf-qwen`・`cf-llama4`・`cf-gemma3`・`mock`）

## 7. 未確認・未実施
- 読み取りAIの提供元は未決定。第一候補 Cloudflare Workers AI の精度を実物のレシートで測ってから決める
- Cloudflare の無料枠・規約は公式資料で未確認（アカウントも未作成）
- 実物のレシートでの VLM の精度は未測定
