// 手順書（Word）を作る。node gen.js <出力パス> <画面写真PC> <画面写真スマホ>
const fs = require("fs");
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, ShadingType,
  AlignmentType, LevelFormat, BorderStyle, ImageRun, PageBreak, Footer, PageNumber, TableOfContents, TabStopType,
} = require("docx");

const [out, shotPc, shotMobile] = process.argv.slice(2);
const FONT = "Yu Gothic";
const MONO = "Consolas";
const W = 9638; // A4 幅 11906 − 余白 1134×2
const ACCENT = "1F4E79";

const t = (text, o = {}) => new TextRun({ text, font: FONT, ...o });
const P = (children, o = {}) => new Paragraph({ children: (Array.isArray(children) ? children : [children]).map((c) => (typeof c === "string" ? t(c) : c)), spacing: { after: 120, line: 276 }, ...o });
const H1 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(s)], pageBreakBefore: true });
const H1first = (s) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [t(s)] });
const H2 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [t(s)] });
const H3 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [t(s)] });
const B = (s, level = 0) => new Paragraph({ numbering: { reference: "bullets", level }, spacing: { after: 60, line: 264 }, children: rich(s) });
let numInst = 0;
const N = (items) => { numInst++; return items.map((s) => new Paragraph({ numbering: { reference: "steps", level: 0, instance: numInst }, spacing: { after: 60, line: 264 }, children: rich(s) })); };
// **太字** を太字にする
function rich(s) { return s.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((x) => (x.startsWith("**") ? t(x.slice(2, -2), { bold: true }) : t(x))); }
const code = (lines) => lines.map((l, i) => new Paragraph({
  children: [new TextRun({ text: l || " ", font: MONO, size: 18 })],
  shading: { type: ShadingType.CLEAR, color: "auto", fill: "F2F2F2" },
  spacing: { after: i === lines.length - 1 ? 160 : 0, line: 260 },
  indent: { left: 200, right: 200 },
}));
const border = { style: BorderStyle.SINGLE, size: 4, color: "BFBFBF" };
const borders = { top: border, bottom: border, left: border, right: border };
function table(rows, widths, head = true) {
  return new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: widths,
    rows: rows.map((r, ri) => new TableRow({ tableHeader: head && ri === 0, children: r.map((c, ci) => new TableCell({
      width: { size: widths[ci], type: WidthType.DXA }, borders,
      shading: head && ri === 0 ? { type: ShadingType.CLEAR, color: "auto", fill: "DCE6F1" } : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: String(c).split("\n").map((line) => new Paragraph({ spacing: { after: 0, line: 240 }, children: head && ri === 0 ? [t(line, { bold: true, size: 20 })] : rich(line).map((r) => r) })),
    })) })),
  });
}
// 囲み（ポイント・注意）
function box(title, lines, fill = "FFF8E1") {
  return new Table({
    width: { size: W, type: WidthType.DXA }, columnWidths: [W],
    rows: [new TableRow({ children: [new TableCell({ width: { size: W, type: WidthType.DXA }, borders, shading: { type: ShadingType.CLEAR, color: "auto", fill },
      margins: { top: 100, bottom: 100, left: 160, right: 160 },
      children: [new Paragraph({ spacing: { after: 60 }, children: [t(title, { bold: true })] }),
        ...lines.map((l) => new Paragraph({ spacing: { after: 40, line: 264 }, children: rich("・" + l) }))] })] })],
  });
}
const gap = () => new Paragraph({ spacing: { after: 120 }, children: [] });
const img = (path, w, h) => new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new ImageRun({ type: "png", data: fs.readFileSync(path), transformation: { width: w, height: h } })] });
function pngSize(p) { const b = fs.readFileSync(p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; }

// 1つの手順を「目的・やること・なぜ・確認・つまずき」で書く
function step({ title, goal, todo, why, check, pitfalls, who, extra = [] }) {
  const c = [H1(title), table([["項目", "内容"], ["目的", goal], ["担当", who]], [1800, W - 1800]), gap(), H2("やること")];
  for (const x of todo) c.push(...(Array.isArray(x) ? N(x) : typeof x === "string" ? [P(rich(x))] : x.code ? code(x.code) : [x]));
  c.push(...extra);
  c.push(H2("なぜそうするのか（解説）"), ...why.map((s) => B(s)));
  c.push(H2("できたかの確認"), ...check.map((s) => B("☐ " + s)));
  if (pitfalls?.length) c.push(gap(), box("つまずきやすい点（実際に起きたこと）", pitfalls));
  return c;
}

const [pw, ph] = pngSize(shotPc); const [mw, mh] = pngSize(shotMobile);
const children = [
  // 表紙
  new Paragraph({ spacing: { before: 2400, after: 240 }, alignment: AlignmentType.CENTER, children: [t("レシート画像 → AI 読み取り → 会計ソフト取込", { size: 40, bold: true, color: ACCENT })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: [t("Web ＋ LINE で動く無料デモの構築手順書", { size: 32, bold: true })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 }, children: [t("Cloudflare Workers ・ Workers AI ・ LINE Messaging API ・ Claude Code", { size: 22, color: "595959" })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, children: [t("2026年12月版", { size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 1200 }, children: [t("自主開発・公開データ／合成データによる検証。実在の企業・顧客の実績ではありません。", { size: 18, color: "7F7F7F" })] }),
  new Paragraph({ children: [new PageBreak()] }),
  new Paragraph({ spacing: { after: 200 }, children: [t("目次", { size: 32, bold: true, color: ACCENT })] }),
  new TableOfContents("目次", { hyperlink: true, headingStyleRange: "1-1" }),
  P([t("※ 目次が空のときは、Word で目次を右クリック →「フィールドの更新」を押してください。", { size: 18, color: "7F7F7F" })]),

  H1("はじめに：このデモでできること"),
  P(rich("領収書やレシートの写真から、**日付・支払先・合計・税率ごとの内訳・登録番号（インボイス）**を読み取り、**勘定科目の候補**を付けて、会計ソフト（freee）に取り込める CSV や Excel に貼れる表にします。LINE で写真を送るだけで結果が返ってくる使い方もできます。")),
  img(shotPc, 440, Math.round(440 * ph / pw)),
  P([t("図1 Web 版の画面（合成の領収書を Mistral で読み取った例。手元で動かしたため、回数の表示は試験用の値）", { size: 18, color: "595959" })], { alignment: AlignmentType.CENTER }),
  H2("この手順書の使い方"),
  table([["読み方", "向いている人"],
    ["この Word を最初から順に読み、手順ごとに手を動かす", "仕組みを理解しながら作りたい人"],
    ["同じフォルダの BUILD_WITH_CLAUDE.md を Claude Code に読ませ、AI に作らせる。この Word は「なぜそうするのか」を確かめるために読む", "早く動くものを作りたい人"]], [5200, W - 5200]),
  gap(),
  box("Claude Code に頼むときの最初の一言（例）", [
    "空のフォルダに BUILD_WITH_CLAUDE.md を置き、Claude Code を起動して次のように伝えます",
    "「BUILD_WITH_CLAUDE.md を読んで、ステップ 0 から順に進めて。各ステップの完了条件が通るまで次に進まないで。⛔ の付いた操作は私に確認してから」",
    "公開・push・秘密の値の登録は、必ずあなたが内容を確認してから許可してください",
  ], "E8F1FB"),

  H1("全体の仕組み"),
  P("いちばん大事な考え方は、「AI に任せる部分」と「決まった処理（ルール）で行う部分」を分けることです。"),
  table([["段階", "やること", "担当", "理由"],
    ["① 読み取り", "写真の文字を、そのまま文字に書き起こす", "AI（画像を読めるAI）\nまたはブラウザ内OCR", "手書き風・かすれ・傾きに強いのは AI。送信したくない人向けにブラウザ内OCR も残す"],
    ["② 取り出し", "日付・合計・税率ごとの内訳・登録番号を取り出す", "ルール（JavaScript）", "同じ入力から必ず同じ結果になり、誤りの原因を追える。AI の作り話が混ざらない"],
    ["③ 検査", "合計と内訳が合うか、税額の計算、日付の範囲を確かめる", "ルール", "人が確認すべき点を自動で示す"],
    ["④ 科目", "支払先・品名の辞書で勘定科目の候補を付ける", "ルール（辞書）", "理由を表示でき、辞書を足すだけで直せる"],
    ["⑤ 出力", "人が確認・修正 → 表をコピー / CSV / JSON、LINE なら返信", "画面・LINE", "最後は必ず人が確認する前提"]], [1300, 3000, 2100, W - 6400]),
  gap(),
  H2("動く場所（すべて無料枠）"),
  table([["部品", "サービス", "役割"],
    ["画面＋中継サーバー", "Cloudflare Workers（1つ）", "画面のファイルを配り、/api/read（AI 読み取り）と /api/line（LINE）を受ける"],
    ["画像を読めるAI", "Cloudflare Workers AI", "Mistral Small 3.1（既定）・Qwen3.8 27B（選択可）。どちらも Apache-2.0"],
    ["回数の記録", "Workers KV", "1人1日の回数・全体の上限・LINE のモデル選択"],
    ["ロボット対策", "Cloudflare Turnstile", "機械的な大量送信を防ぐ"],
    ["LINE", "LINE Messaging API", "写真の受付と返信（返信だけ使うので無料）"],
    ["ソースコード", "GitHub", "版の管理と公開"]], [2300, 2800, W - 5100]),
  gap(),
  H2("費用（2026年12月時点の公式情報）"),
  table([["サービス", "無料の範囲", "超えたとき"],
    ["Cloudflare Workers", "1日10万リクエスト。画面のファイル配信は無制限", "エラーで止まる（課金されない）"],
    ["Workers AI", "1日 10,000 Neurons（合成画像1枚の実測: Mistral 約43・Qwen 約95）", "エラーで止まる（有料プランにしない限り）"],
    ["Workers KV", "書き込み1日1,000回", "エラーで止まる"],
    ["Turnstile", "無料・回数無制限", "—"],
    ["LINE 公式アカウント", "コミュニケーションプラン月額0円。返信は通数に数えない", "プッシュ通知は200通/月まで（このデモでは使わない）"]], [2300, 4400, W - 6700]),
  P([t("料金や無料枠は変わることがあります。始める前に各社の公式ページで確認してください。", { size: 18, color: "7F7F7F" })]),

  H1("始める前のルール（安全のために）"),
  P("便利なデモほど、個人情報や秘密の値の扱いで事故が起きやすくなります。次のルールは最初に決めておきます。"),
  table([["ルール", "理由"],
    ["秘密の値（API キー・トークン）は**リポジトリの外のファイル**に置き、画面や会話に表示しない", "Git に入れると公開され、取り消せない。AI との会話の記録にも残る"],
    ["公開・push・秘密の登録は、**人が内容を確かめてから許可**する", "AI が間違えても、外に出る前に止められる"],
    ["実物のレシートは Git にも公開物にも入れない（private フォルダ＋除外設定）", "カード番号の一部・会員番号などが写っている"],
    ["版ごとに「テスト → 凍結（ハッシュ記録）→ 承認 → 公開」", "どの版を公開したか後から確かめられる。戻せる"],
    ["測っていない数字を実績として書かない", "1枚の結果で「精度100%」と言わない"]], [5200, W - 5200]),
  gap(),
  box("実際に起きた失敗", [
    "秘密のファイルの形を確かめるとき、JSON の読み込みエラーのメッセージに**トークンがそのまま表示**された。→ 秘密のファイルは伏せ字にしてから形を確かめる。表示されたら発行元で再発行する",
    "LINE の値を JSON の { } の外に貼ってしまい、読み込めなかった。→ 書き方の見本（手順 5）どおりに入れる",
  ]),

  ...step({
    title: "手順 0　準備（道具とアカウント）", who: "人",
    goal: "作業に必要な道具とアカウントをそろえる",
    todo: [[
      "Node.js（20 以上）と Git を入れる。Windows なら公式サイトのインストーラーで入れ、PowerShell を開き直す",
      "Cloudflare のアカウントを作る（無料・カード不要）",
      "GitHub のアカウントを作る（公開する場合）。メールアドレスを公開したくなければ、GitHub の noreply アドレスを git に設定する",
      "LINE で受け付けたい場合は、LINE のアカウントを用意する（手順 6 で使う）",
      "Claude Code を使う場合は入れておく",
    ], "作業用のフォルダを作り、git init します。.gitignore には次を入れます。", { code: ["node_modules/", ".wrangler/", ".dev.vars", ".env*", "site/samples/private/", "eval/private/"] }],
    why: [
      "Node.js は、ルールのテストと Cloudflare の道具（wrangler）を動かすために使う",
      "最初に .gitignore を作るのは、実物のレシートや秘密のファイルを**うっかり Git に入れない**ため。後から消しても履歴に残る",
    ],
    check: ["node -v と git --version が表示される", ".gitignore に private と秘密のファイルの行がある"],
    pitfalls: ["git を入れた直後は、開いていた PowerShell では「git が見つからない」と出る。ウィンドウを開き直す"],
  }),

  ...step({
    title: "手順 1　ルール（項目を取り出す処理）を作る", who: "AI（Claude Code）＋ 人の確認",
    goal: "書き起こした文字から、日付・支払先・合計・税率ごとの内訳・登録番号・勘定科目を取り出し、検査する",
    todo: [
      "site/core/receipt.js を、ほかの部品に頼らない JavaScript で作ります。ブラウザ・テスト（Node）・Cloudflare の3か所で同じものを使います。",
      [
        "**正規化**: 全角・半角をそろえる。「\\」「*」を「¥」に、「¥1 094」を「¥1094」に、税の行の「1096」を「10%」に戻す（OCR の典型的な崩れ）",
        "**日付**: 2026年12月3日・2026/12/ 3・令和・R8.12.3 などを YYYY-MM-DD に",
        "**登録番号**: T＋13桁",
        "**合計**: 見出し（合計・総合計など）の行の金額。見つからなければ ¥ の付いた最大の金額",
        "**税率ごとの内訳**: 「8%対象 ¥714」「外税8% ¥57」などから、税率・対象額・税額",
        "**検査**: 内訳の合計と合計金額を照らし合わせ、内税か外税かを決める。合わなければ「確認が必要な点」に出す",
        "**勘定科目**: 支払先・品名のキーワード辞書（config/accounts.json）。理由も表示",
        "**出力**: 会計ソフト取込 CSV（列は config/export_freee.json）と、Excel 貼り付け用のタブ区切り",
      ],
      "テストは、合成や架空のレシートの文字だけで作ります（実物の文字はテストに入れない）。",
      { code: ["node --test tests/*.test.mjs"] },
    ],
    why: [
      "AI に「合計はいくら？」と聞くと、もっともらしい間違いを返すことがある。**AI には書き起こしだけ**をさせ、判断はルールで行うと、同じ入力から必ず同じ結果になり、誤りの原因も追える",
      "内訳と合計を照合する検査があると、読み取りの誤りを人に知らせられる（このデモでも実際に役立った）",
      "勘定科目を辞書で決めると、なぜその科目なのかを表示でき、辞書を足すだけで直せる",
    ],
    check: ["テストがすべて成功する", "8% と 10% が混ざったレシート、外税のレシートで正しく取り出せる"],
    pitfalls: [
      "実物のレシートで AI が「合計」を「**含 計**」と読み、ルールが合計の行を見つけられず、「お買上**商品数:4**」の 4 を合計にした。→ 「含計」「台計」も合計の見出しにする（ただし小計より小さい金額は使わない）。「商品数」「点数」の行は合計にしない",
      "Mistral が改行をすべて消して、レシート全体を**1行**で返したことがある（文字は正しい）。行ごとに処理するルールでは何も取り出せなかった。→ AI への指示に「1行ごとに必ず改行」を足し、ルールの側でも、¥ の金額が3つ以上ある長い行は分け直す",
      "支店名に「駅」が入る店（〇〇駅南店）が交通費になった。→ 辞書から「駅」を外す",
      "チェーン店は社名の次の行に支店名があるので、つなげて「まいばすけっと 北千住駅南店」のようにする",
    ],
  }),

  ...step({
    title: "手順 2　画面を作る（ブラウザ内OCR だけで動く版）", who: "AI ＋ 人の確認",
    goal: "サーバーなしでも動く画面を作る。画像はどこにも送らない",
    todo: [[
      "index.html に「1. 画像を選ぶ」「2. 確認して直す」「3. 出力」の3つの区画を作る",
      "ブラウザ内OCR（Tesseract.js 7 と日本語データ）を、サイトの中に置いた公式配布物から読み込む（外部の CDN を使わない）",
      "読み取り部品を同じ形（id・名前・送信するか・準備・読み取り）にして、選択肢に並べる",
      "「表をコピー」「CSV をダウンロード」「JSON をダウンロード」のボタンを付ける",
      "使っている部品のライセンス文を THIRD_PARTY_NOTICES.txt にまとめる",
    ], { code: ["python -m http.server 8765 --bind 127.0.0.1 --directory site", "→ ブラウザで http://127.0.0.1:8765/ を開く"] }],
    why: [
      "読み取り部品を同じ形にしておくと、**読み取りの部分だけを差し替えて**精度を比べられる（取り出しのルールは共通）",
      "ブラウザ内OCR を残すと、AI の回数を使い切った人や、画像を外に送りたくない人も使える",
      "CDN を使わずサイト内に置くと、外部への通信が増えず、配布物のライセンスも管理しやすい",
    ],
    check: ["合成の領収書を選ぶと項目が表示され、CSV が保存できる", "パソコンとスマホ幅（390px）で横にはみ出さない"],
    pitfalls: ["ブラウザ内OCR は、実物のレシートでは ¥・%・数字をよく読み違える（このデモの実物1枚では6項目中2項目しか正解しなかった）。これが AI を入れた理由"],
  }),

  ...step({
    title: "手順 3　Cloudflare で画面と AI をつなぐ（手元で）", who: "AI ＋ 人（ログイン）",
    goal: "画面・中継サーバー・AI を1つの Cloudflare Worker にまとめ、手元で動かす（まだ公開しない）",
    todo: [[
      "worker フォルダに wrangler（Cloudflare の道具）を入れ、npx wrangler login でログインする（ブラウザで許可）",
      "wrangler.toml で、画面のファイル（site）と AI（Workers AI）と回数の記録（KV）をつなぐ",
      "中継サーバー（src/index.js）に /api/health（状態）と /api/read（読み取り）を作る",
      "読み取り AI の差し替え口（src/providers.js）に Mistral と Qwen を登録する。モデル名は npx wrangler ai models list で実在を確かめる",
      "公開デモを止めないための制限を入れる（下の表）",
      "実物のレシートを公開物から除く設定（site/.assetsignore に samples/private）",
    ], { code: ["cd worker", "npx wrangler dev --ip 127.0.0.1 --port 8790 --var ALLOW_NO_TURNSTILE:true --var TURNSTILE_SITE_KEY:", "→ http://127.0.0.1:8790/ を開く"] }],
    extra: [H3("公開デモの制限（多くの公開デモと同じ考え方）"),
      table([["制限", "値（例）", "目的"],
        ["1人1日の回数", "3回（AI 全モデル合算）", "一人に使い切られない"],
        ["全体の1日上限", "60回", "無料枠に収める"],
        ["ロボット対策", "Turnstile", "機械的な大量送信を防ぐ"],
        ["送ってよいページ", "同じURLの画面だけ", "他サイトからの流用を防ぐ"],
        ["画像サイズ", "1.5MB（画面で長辺1600pxに縮小）", "費用と通信量を抑える"],
        ["停止スイッチ", "ENABLED=false", "異常時にすぐ止める"]], [2300, 3300, W - 5600]), gap()],
    why: [
      "画面と中継サーバーを同じ URL にすると、別の場所からの呼び出しを許可する設定（CORS）がいらず、独自ドメインも不要",
      "AI の鍵（API キー）がいらない。Cloudflare の中で AI を呼ぶ仕組み（バインディング）を使うので、鍵を画面に置く危険がない",
      "回数は日本時間ではなく UTC の日付で数える。Workers AI の無料枠が UTC の0時（日本時間の朝9時）に戻るため",
      "AI のモデル一覧は変わるので、名前を覚えで書かず、実際の一覧で確かめる",
    ],
    check: ["http://127.0.0.1:8790/ で「画像を読めるAI」が最初の選択肢に出て、合成画像を読める", "/samples/private/ の画像が 404 になる", "npx wrangler deploy --dry-run が成功する"],
    pitfalls: [
      "ロボット対策の置き場所を id=\"turnstile\" にしたら、ブラウザが window.turnstile をその要素と取り違え、公開後に AI が選択肢に出なかった。→ 置き場所を turnstile-box にする",
      "手元では Turnstile を省いて試していたので気づかなかった。→ Cloudflare 公式の**テスト用キー**（必ず通る）で、手元でも Turnstile を含めて試す",
    ],
  }),

  ...step({
    title: "手順 4　精度を確かめる", who: "AI ＋ 人（実物のレシートの用意）",
    goal: "読み取り方式ごとの精度を、同じ物差しで比べる",
    todo: [[
      "合成の領収書（架空の店・金額）を作り、正解を書いておく。ルールの調整に使う組と、一度も見ない組（実力の測定用）に分ける",
      "ブラウザを自動で操作して読み取らせ、項目ごとの正誤を集計するスクリプトを作る",
      "実物のレシートは、持ち主の許可を得たものだけ使い、private フォルダに置く",
      "AI の書き起こした文字も保存し、誤りが「読み取り」と「ルール」のどちらのせいかを分ける",
    ]],
    extra: [H3("このデモでの結果（実物のレシート1枚・6項目）"),
      table([["読み取り方式", "正解", "時間", "メモ"],
        ["Mistral Small 3.1（AI・既定）", "6/6", "約7〜9秒", "使用量が少ない（約43 Neurons）"],
        ["Qwen3.8 27B（AI）", "6/6", "約8〜14秒", "書き起こしがほぼ一字一句正しい"],
        ["Llama 4 Scout（AI）", "6/6", "約11秒", "公式の対応言語に日本語がない"],
        ["Moondream 3.1 9B（小さい AI）", "2/6", "約50秒", "日本語に弱い"],
        ["ブラウザ内OCR（Tesseract）", "2/6", "約1.4秒", "¥・%・数字を読み違える"]], [3300, 1100, 1600, W - 6000]),
      P([t("※ 実物は1枚だけなので、精度の判断には足りません。5〜10枚に増やして測ることをおすすめします。", { size: 18, color: "7F7F7F" })])],
    why: [
      "調整に使った画像で測ると、成績が良く見えてしまう。**一度も見ていない画像**で測った数字を実力とする",
      "「AI は正しく読めていたのに、ルールが誤った」ことがある（手順 1 の「含 計」）。書き起こしを残すと原因がすぐ分かる",
      "小さい AI は安くて速いが、日本語のレシートでは使えなかった。大きさより「日本語が読めるか」で選ぶ",
    ],
    check: ["方式ごとの比較表と、使った枚数を記録した"],
    pitfalls: [
      "ルールを直したら、合成画像の正解率が下がっていないか必ず測り直す（このデモでも、一度直したら 83% → 80% に下がり、条件を足して戻した）",
      "既定の AI を替えたら、実物だけでなく合成画像でも読ませる。Mistral は実物では改行を保ったが、合成の写真では全体を1行で返した（手順 1 の対策で解決）",
    ],
  }),

  ...step({
    title: "手順 5　インターネットに公開する（Cloudflare）", who: "人の承認 → AI",
    goal: "誰でも使える URL で公開する",
    todo: [[
      "アカウントの workers.dev のサブドメイン（URL の一部）を確かめる。本名やメールアドレスと分かる名前は避ける",
      "回数を記録する KV を作る（npx wrangler kv namespace create COUNTER）",
      "Turnstile のウィジェットを作る。許可するホスト名は公開 URL。サイトキーは設定ファイルへ、秘密鍵は秘密のファイルへ",
      "秘密のファイル（リポジトリの外）を作る（形は下の見本）",
      "公開する",
    ], { code: ["{\"TURNSTILE_SECRET\":\"…\",\"LINE_CHANNEL_SECRET\":\"…\",\"LINE_CHANNEL_ACCESS_TOKEN\":\"…\"}", "", "cd worker", "npx wrangler deploy --secrets-file <秘密のファイル>"] },
    "公開 URL は https://<アプリ名>.<サブドメイン>.workers.dev になります。独自ドメインは不要です（買うと費用がかかります）。"],
    why: [
      "秘密の値は公開と同時に登録でき、ファイルはリポジトリの外にあるので Git に入らない",
      "2回目以降、プログラムだけ直したときは npx wrangler deploy だけでよい（登録した秘密の値は残る）",
    ],
    check: ["公開 URL で画面が出る", "/api/health が ok を返す", "実物のレシートの URL が 404", "トークンなしの送信・他サイトからの送信が 403", "画面のあるブラウザで AI の読み取りができる", "1人の上限を超えると止まり、ブラウザ内OCR へ案内が出る"],
    pitfalls: ["自動操作のブラウザ（ヘッドレス）では Turnstile の確認が終わらない。Turnstile が自動操作を止めているためで、正常な動き。確認は普通のブラウザで行う"],
  }),

  ...step({
    title: "手順 6　LINE で受け付けて返信する", who: "人（LINE の設定）＋ AI",
    goal: "LINE で写真を送ると、読み取り結果が返ってくるようにする",
    todo: [
      H3("人がする LINE 側の設定"),
      [
        "LINE公式アカウントを作る（コミュニケーションプラン・月額0円）",
        "LINE Official Account Manager の設定で Messaging API を有効にする",
        "LINE Developers コンソールで「チャネルシークレット」と「チャネルアクセストークン（長期）」を発行し、**秘密のファイルに書く**（チャットには貼らない）",
        "Webhook URL に https://<公開URL>/api/line を入れ、「Webhook の利用」をオンにする",
        "応答設定で「応答メッセージ」（自動応答）をオフにする",
      ],
      H3("AI が作るもの（src/line.js）"),
      [
        "LINE から届いた通知の署名を確かめる（偽物を受け付けない）",
        "すぐに「受け取った」と返し、読み取りは裏で続ける",
        "写真 → 回数の確認 → 読み込み中の表示 → LINE から画像を取得 → AI で書き起こし → 手順 1 のルール → 返信",
        "文字のメッセージには使い方を返す。「qwen」「mistral」でモデルを切り替える（利用者ごとに30日覚える）",
        "プライバシーポリシーのページ（privacy.html）を作り、案内文にリンクする",
      ],
      { code: ["npx wrangler secret bulk <秘密のファイル>   （LINE の値を登録）"] },
    ],
    extra: [H3("返信の例（決まった文面に、取り出した値を入れる）"),
      ...code(["レシートを読み取りました（AI の読み取り結果です。必ず確認してください）", "", "日付: 2026-11-28", "支払先: 株式会社サンプルマート", "合計: ¥1,094", "登録番号: T9999999999999", "勘定科目（候補）: 消耗品費", "10%対象: ¥770（税 ¥70）", "8%対象: ¥324（税 ¥24）", "", "読み取り: mistral-small-3.1-24b-instruct・本日の残り 2 回"])],
    why: [
      "**返信の文章は AI に作らせず、決まった文面**にする。AI が余計なことを書き足す心配がなく、いつも同じ形で返る",
      "LINE の返信（Reply API）は、無料プランの通数（月200通）に数えられない。こちらから一斉に送る機能は使わないので無料のまま",
      "LINE の規約で、利用者がいつでも見られるプライバシーポリシーと、利用者の同意が必要",
      "LINE の返信は、通知を受けてから1分以内に送る必要がある。先に「受け取った」と返し、読み取りは裏で続ける",
    ],
    check: ["LINE の管理画面の「検証」（Webhook の疎通試験）が成功する", "友だち追加で使い方が届く", "写真を送ると10秒ほどで結果が返る", "4回目は上限の案内が返る"],
    pitfalls: [
      "LINE 版は画像を縮小せずに AI に渡すため、Web 版と書き起こしが少し変わり、合計の誤り（手順 1 の「含 計」）が LINE だけで起きた。→ 同じ条件で再現して原因を分ける",
      "チャネルアクセストークンを会話や画面に出してしまったら、LINE Developers で再発行する",
    ],
  }),

  ...step({
    title: "手順 7　GitHub で公開し、版を管理する", who: "人の承認 → AI",
    goal: "ソースコードを公開し、どの版を公開したか後から分かるようにする",
    todo: [[
      "版ごとに、テスト → 凍結（全ファイルの SHA-256 とまとめのハッシュを記録）→ 承認 → 公開 → push の順で進める",
      "版の目印（タグ。v0.2.0 など）を付けて push する",
      "README に、何をするか・構成・制限・評価（枚数つき）・未確認の点を書く",
      "他の人にコードを使ってもらうなら、ライセンスのファイル（例: MIT）を置く",
    ], { code: ["git tag -a v0.2.5 -m \"v0.2.5\"", "git push origin main v0.2.5"] }],
    why: [
      "公開中の版と手元の版が違うと、不具合の原因を追えない。タグとハッシュで「何を公開したか」を固定する",
      "コミットの説明は短い1行にする。GitHub のファイル一覧に、そのファイルを最後に変えたときの説明が表示されるため",
      "ライセンスのファイルがないと、他の人はコードを再利用してよいか判断できない",
    ],
    check: ["GitHub に main とタグが反映されている", "README から公開 URL・評価・ライセンス文書にたどれる"],
    pitfalls: [],
  }),

  H1("運用：公開したあとにすること"),
  table([["やりたいこと", "方法"],
    ["AI だけ止める", "設定の ENABLED を false にして公開し直す（ブラウザ内OCR は使える）"],
    ["全部止める", "npx wrangler delete"],
    ["使用量を見る", "Cloudflare のダッシュボード → Workers AI → 利用状況"],
    ["回数の上限を変える", "PER_IP_DAILY・GLOBAL_DAILY・LINE_PER_USER_DAILY を変えて公開し直す"],
    ["AI のモデルを替える", "差し替え口に追加 → 実物と合成で採点 → 既定・選択肢を変える"],
    ["秘密の値が漏れた", "発行元で再発行 → 秘密のファイルを更新 → npx wrangler secret bulk"],
    ["規約・料金の見直し", "3か月ごとに、Workers AI のデータの扱いと料金、LINE の料金と規約を確認"]], [2800, W - 2800]),
  gap(),
  H1first("付録：つまずきやすい点のまとめ"),
  table([["症状", "原因", "直し方"],
    ["公開後、AI が選択肢に出ない", "Turnstile の置き場所の id が window.turnstile と衝突", "id を turnstile-box に。テスト用キーで手元確認"],
    ["合計が ¥4 になる", "「合計」の読み違い（含 計）＋「商品数:4」を合計として拾った", "読み違いの見出しを追加、個数の行を除外"],
    ["支払先・合計が空になる", "AI が改行を消して全体を1行で返した", "指示文に「1行ごとに改行」、ルールで行を分け直す"],
    ["ヘッドレスのブラウザで読めない", "Turnstile が自動操作を止める（正常）", "普通のブラウザで確認"],
    ["秘密のファイルが読めない", "値を JSON の { } の外に貼った", "見本どおりの形にする"],
    ["秘密の値が表示された", "読み込みエラーのメッセージに値が含まれた", "伏せ字で形を確認する。表示されたら再発行"],
    ["git が見つからない", "インストール前に開いた PowerShell", "開き直す"],
    ["小さい AI が使えない", "日本語のレシートに弱い・アカウントで使えないモデルがある", "実物で採点して選ぶ"]], [2600, 3600, W - 6200]),
  gap(),
  img(shotMobile, 230, Math.round(230 * mh / mw)),
  P([t("図2 スマホ幅（390px）の表示", { size: 18, color: "595959" })], { alignment: AlignmentType.CENTER }),
];

const doc = new Document({
  creator: "receipt-to-freee-demo", title: "レシート画像 → AI 読み取り デモ 構築手順書",
  styles: {
    default: { document: { run: { font: FONT, size: 21 } } },
    paragraphStyles: [
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 32, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 200 }, keepNext: true, outlineLevel: 0, border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: ACCENT, space: 4 } } } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 26, bold: true, color: "2E2E2E" }, paragraph: { spacing: { before: 240, after: 120 }, keepNext: true, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { font: FONT, size: 22, bold: true, color: "404040" }, paragraph: { spacing: { before: 180, after: 80 }, keepNext: true, outlineLevel: 2 } },
    ],
  },
  numbering: { config: [
    { reference: "bullets", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480, hanging: 240 } } } },
      { level: 1, format: LevelFormat.BULLET, text: "–", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 960, hanging: 240 } } } }] },
    { reference: "steps", levels: [{ level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480, hanging: 360 } } } }] },
  ] },
  features: { updateFields: true },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1134, right: 1134 } } },
    footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18 })] })] }) },
    children,
  }],
});
Packer.toBuffer(doc).then((b) => { fs.writeFileSync(out, b); console.log("作成:", out, b.length, "bytes"); });
