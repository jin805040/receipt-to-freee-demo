// 読み取りAIの差し替え口。どれも read(bytes, mediaType, env) → { text, model } の形にする。
// 公開用は cf-qwen（2026-12-04 決定。実物のレシートで6項目すべて正解・Apache-2.0・学習に使わない）。他は比較用。

// 全ての提供元で共通の指示: レシートの文字をそのまま書き起こす（項目の判断はページ側のルールで行う）
export const TRANSCRIBE_PROMPT = [
  "この画像は日本のレシートまたは領収書です。",
  "印字されている文字を、上から順に1行ずつ、そのまま書き起こしてください。",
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

function workersAi(model) {
  return {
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

export const providers = {
  // モデルIDは 2026-12-04 に wrangler ai models list で確認（画像入力 vision=true のもの）
  "cf-qwen": workersAi("@cf/qwen/qwen3.8-27b"),
  "cf-gemma4": workersAi("@cf/google/gemma-4-26b-a4b-it"),
  "cf-llama4": workersAi("@cf/meta/llama-4-scout-17b-16e-instruct"),
  "cf-mistral": workersAi("@cf/mistralai/mistral-small-3.1-24b-instruct"),
  "cf-llama32": workersAi("@cf/meta/llama-3.2-11b-vision-instruct"),
  // 試験用: 画像を読まずに決まった文字を返す（中継サーバーの動作確認用。外部には送らない）
  mock: {
    async read(bytes) {
      return { model: "mock", text: `試験用の返答（画像 ${bytes.length} バイトを受け取りました）\n合計 ¥0` };
    },
  },
};
