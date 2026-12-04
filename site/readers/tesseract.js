// 読み取り部品: Tesseract.js（ブラウザ内OCR。画像はどこにも送らない）
// どの読み取り部品も同じ形にする: { id, label, sendsImage, init(cfg, onProgress) → 使えるか, read(file) → { text } }
// 読み取った文字から項目を取り出す処理（core/receipt.js）は、どの部品でも共通。

function loadScript(src) {
  return new Promise((ok, ng) => {
    const s = document.createElement("script");
    s.src = src; s.onload = ok; s.onerror = () => ng(new Error(src + " を読み込めません"));
    document.head.appendChild(s);
  });
}

// 読み取り前の下処理: 長辺を約1800pxにそろえ、グレースケール化してコントラストを上げる
async function preprocess(file) {
  const img = await createImageBitmap(file);
  const scale = Math.min(2.5, 1800 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const y = 0.299 * d.data[i] + 0.587 * d.data[i + 1] + 0.114 * d.data[i + 2];
    const v = Math.max(0, Math.min(255, (y - 128) * 1.4 + 128));
    d.data[i] = d.data[i + 1] = d.data[i + 2] = v;
  }
  g.putImageData(d, 0, 0);
  return c;
}

export function createTesseractReader(cfg) {
  let worker = null;
  let progress = () => {};
  return {
    id: "tesseract",
    label: "ブラウザ内OCR（Tesseract.js・送信なし）",
    sendsImage: false,
    async init(onProgress = () => {}) {
      progress = onProgress;
      try { await loadScript(cfg.script); } catch { return false; }       // 部品が未配置
      const head = await fetch(cfg.langPath + cfg.lang + ".traineddata", { method: "HEAD" }).catch(() => null);
      if (!head || !head.ok) return false;                               // 日本語の学習データが未配置
      worker = await window.Tesseract.createWorker(cfg.lang, 1, {
        workerPath: cfg.workerPath, corePath: cfg.corePath, langPath: cfg.langPath,
        gzip: false,                                                     // tessdata_fast を非圧縮で置く
        logger: (m) => { if (m.status === "recognizing text") progress(m.progress); },
      });
      return true;
    },
    async read(file) {
      const { data } = await worker.recognize(await preprocess(file));
      return { text: data.text };
    },
  };
}
