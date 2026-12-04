// 読み取り部品: 画像を読めるAI（VLM）。中継サーバー（Cloudflare Workers の worker/）に画像を送り、書き起こした文字を受け取る。
// API キーは中継サーバーだけが持つ。ページには置かない。回数制限・ロボット対策も中継サーバー側で行う。
// 形は tesseract.js と同じ: { id, label, sendsImage, init, read }

// 送る前に縮小して JPEG にする（通信量と読み取り費用を抑える。長辺 1600px）
async function shrink(file, maxSide = 1600, quality = 0.85) {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return await new Promise((ok) => c.toBlob(ok, "image/jpeg", quality));
}

function loadTurnstile() {
  // id="..." の要素は window の同名プロパティにもなるので、関数があるかで判定する
  if (typeof window.turnstile?.render === "function") return Promise.resolve();
  return new Promise((ok, ng) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.onload = ok; s.onerror = () => ng(new Error("ロボット対策の部品を読み込めません"));
    document.head.appendChild(s);
  });
}

export function createVlmReader(cfg) {
  let widgetId = null;
  const getToken = async () => {
    if (!cfg.turnstileSiteKey) return "";                       // ローカル試験では使わない
    window.turnstile.reset(widgetId);
    window.turnstile.execute(widgetId);
    return await new Promise((ok, ng) => {
      const t0 = Date.now();
      const tick = () => {
        const tok = window.turnstile.getResponse(widgetId);
        if (tok) ok(tok); else if (Date.now() - t0 > 30000) ng(new Error("ロボット対策の確認が終わりません")); else setTimeout(tick, 300);
      };
      tick();
    });
  };
  return {
    id: "vlm",
    label: cfg.label ?? "画像を読めるAI（中継サーバーに送信）",
    sendsImage: true,
    async init() {
      if (!cfg.endpoint) return false;                           // 中継サーバーが未設定なら使わない
      // 中継サーバーが動いているかを確かめる。GitHub Pages など中継サーバーのない場所では 404 になり、使わない
      const res = await fetch(cfg.endpoint.replace(/\/$/, "") + "/health", { cache: "no-store" }).catch(() => null);
      const h = res?.ok ? await res.json().catch(() => null) : null;
      if (!h?.ok || h.enabled === false) return false;
      if (!cfg.turnstileSiteKey && h.turnstileSiteKey) cfg.turnstileSiteKey = h.turnstileSiteKey;
      if (cfg.turnstileSiteKey) {
        await loadTurnstile();
        const box = document.getElementById(cfg.turnstileContainer ?? "turnstile-box");
        widgetId = window.turnstile.render(box, { sitekey: cfg.turnstileSiteKey, size: "flexible", execution: "execute" });
      }
      return true;
    },
    async read(file) {
      const body = new FormData();
      body.append("image", await shrink(file), "receipt.jpg");
      body.append("token", await getToken());
      const res = await fetch(cfg.endpoint.replace(/\/$/, "") + "/read", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? `中継サーバーのエラー（${res.status}）`);
      return { text: data.text, model: data.model, remaining: data.remaining };
    },
  };
}
