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

// 中継サーバーの /health が返す一覧（既定のAIが先頭）から、AIごとの読み取り部品を作る。
// 中継サーバーが無い・止まっている場合は空の一覧（＝AIは選択肢に出ない）。回数は中継サーバー側で全AI合算
export async function createVlmReaders(cfg) {
  if (!cfg.endpoint) return [];                                  // 中継サーバーが未設定なら使わない
  const base = cfg.endpoint.replace(/\/$/, "");
  // GitHub Pages など中継サーバーのない場所では 404 になり、使わない
  const res = await fetch(base + "/health", { cache: "no-store" }).catch(() => null);
  const h = res?.ok ? await res.json().catch(() => null) : null;
  if (!h?.ok || h.enabled === false) return [];
  const siteKey = cfg.turnstileSiteKey || h.turnstileSiteKey || "";
  let widgetId = null;
  if (siteKey) {
    await loadTurnstile();
    const box = document.getElementById(cfg.turnstileContainer ?? "turnstile-box");
    widgetId = window.turnstile.render(box, { sitekey: siteKey, size: "flexible", execution: "execute" });
  }
  const getToken = async () => {
    if (!siteKey) return "";                                     // ローカル試験では使わない
    window.turnstile.reset(widgetId);
    window.turnstile.execute(widgetId);
    return await new Promise((ok, ng) => {
      const t0 = Date.now();
      const tick = () => {
        const tok = window.turnstile.getResponse(widgetId);
        if (tok) ok(tok); else if (Date.now() - t0 > 60000) ng(new Error("ロボット対策の確認が終わりません。ページを読み込み直してください")); else setTimeout(tick, 300);
      };
      tick();
    });
  };
  const list = h.providers?.length ? h.providers : [{ id: h.provider, label: cfg.label }];
  return list.map((p, i) => ({
    id: i === 0 ? "vlm" : `vlm-${p.id}`,                         // 既定のAIは "vlm"（?reader=vlm で選べる）
    label: p.label ?? cfg.label ?? "画像を読めるAI（中継サーバーに送信）",
    sendsImage: true,
    perIpDaily: h.perIpDaily,
    async init() { return true; },
    async read(file) {
      const body = new FormData();
      body.append("image", await shrink(file), "receipt.jpg");
      body.append("token", await getToken());
      if (p.id) body.append("model", p.id);
      const res = await fetch(base + "/read", { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message ?? `中継サーバーのエラー（${res.status}）`);
      return { text: data.text, model: data.model, remaining: data.remaining };
    },
  }));
}
