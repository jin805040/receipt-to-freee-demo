// 読み取りAIの差し替え口。どれも read(bytes, mediaType, env) → { text, model } の形にする。
// 公開用は cf-mistral（既定）と cf-qwen（選択可）（2026-12-04 ユーザー決定）。他は比較用。

// 全ての提供元で共通の指示: レシートの文字をそのまま書き起こす（項目の判断はページ側のルールで行う）
export const TRANSCRIBE_PROMPT = [
  "この画像は日本のレシートまたは領収書です。",
  "印字されている文字を、上から順に1行ずつ、そのまま書き起こしてください。",
  "レシートの1行ごとに必ず改行を入れてください。複数の行を1行にまとめないでください。",
  "金額の ¥ 記号・カンマ・%・※ などの記号もそのまま書きます。読めない文字は推測で補わず「?」にします。",
  "書き起こした文字だけを出力し、説明や見出しは付けないでください。",
].join("\n");

const toBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

// Cloudflare Workers AI（無料枠: 1日 10,000 Neurons・カード不要・入力を学習に使わない＝2026-12-04 公式ページで確認・台帳 PASS）
// 通常は Workers の AI バインディング（env.AI）。バインディングが無い環境だけ REST API（CF_ACCOUNT_ID・CF_API_TOKEN）で呼ぶ。
// 送る形式（OpenAI 互換の messages に data URL の画像）は 2026-12-04 に実際に呼んで確認済み。
async function workersAiRun(model, input, env) {
  if (env.AI) return await env.AI.run(model, input);
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/ai/run/${model}`;
  const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(input) });
  const d = await r.json();
  if (!r.ok || d.success === false) { const e = new Error("workers ai error"); e.status = r.status; e.detail = d.errors; throw e; }
  return d.result;
}

function workersAi(model, label) {
  return {
    label: label ?? model,
    async read(bytes, mediaType, env) {
      const input = {
        messages: [{ role: "user", content: [
          { type: "text", text: TRANSCRIBE_PROMPT },
          { type: "image_url", image_url: { url: `data:${mediaType};base64,${toBase64(bytes)}` } },
        ] }],
        max_tokens: 4096,          // 考えてから答えるモデル（Gemma 4 など）は、考える分も含めて足りるようにする
        temperature: 0,
      };
      const out = await workersAiRun(model, input, env);
      const text = out?.response ?? out?.choices?.[0]?.message?.content ?? "";
      return { model: model.replace(/^@cf\/[^/]+\//, ""), text: typeof text === "string" ? text : JSON.stringify(text) };
    },
  };
}

// 選べる読み取りAI: 既定（PROVIDER）を先頭に、ALLOWED_PROVIDERS（カンマ区切り）を続ける。Web 版・LINE 版で共通
export const selectable = (env) => [...new Set([env.PROVIDER ?? "mock", ...(env.ALLOWED_PROVIDERS ?? "").split(",").map((s) => s.trim()).filter(Boolean)])]
  .filter((id) => providers[id]);

export const providers = {
  // モデルIDは 2026-12-04 に wrangler ai models list で確認（画像入力 vision=true のもの）
  // 公開用: 既定は Mistral（Qwen と同じ精度で使用量が半分以下＝2026-12-04 測定）。Qwen も選べる。どちらも Apache-2.0
  "cf-mistral": workersAi("@cf/mistralai/mistral-small-3.1-24b-instruct", "画像を読めるAI・Mistral Small 3.1（中継サーバーに送信）"),
  "cf-qwen": workersAi("@cf/qwen/qwen3.8-27b", "画像を読めるAI・Qwen3.8 27B（中継サーバーに送信）"),
  "cf-gemma4": workersAi("@cf/google/gemma-4-26b-a4b-it"),
  "cf-llama4": workersAi("@cf/meta/llama-4-scout-17b-16e-instruct"),
  "cf-llama32": workersAi("@cf/meta/llama-3.2-11b-vision-instruct"),
  // Qwen3.8 27B より小さい候補（2026-12-04 追加・比較用）
  "cf-apertus": workersAi("@cf/swiss-ai/apertus-v1.5-8b"),
  // Moondream は入力の形が違う（task・image・question。2026-12-04 にモデルの schema で確認）
  "cf-moondream": {
    async read(bytes, mediaType, env) {
      const out = await workersAiRun("@cf/moondream/moondream3.1-9B-A2B", {
        task: "query", image: `data:${mediaType};base64,${toBase64(bytes)}`, // 日本語の指示だと指示文を書き写してしまうため英語で指示する
        question: "Transcribe all text in this Japanese receipt exactly as printed, line by line, including ¥, commas, % and ※. Output only the text.",
        reasoning: false, temperature: 0, max_tokens: 4096, stream: false,
      }, env);
      const text = out?.answer ?? out?.result?.answer ?? out?.response ?? "";
      return { model: "moondream3.1-9B-A2B", text: typeof text === "string" ? text : JSON.stringify(text) };
    },
  },
  // 試験用: 画像を読まずに決まった文字を返す（中継サーバーの動作確認用。外部には送らない）
  mock: {
    async read(bytes) {
      return { model: "mock", text: `試験用の返答（画像 ${bytes.length} バイトを受け取りました）\n合計 ¥0` };
    },
  },
};
