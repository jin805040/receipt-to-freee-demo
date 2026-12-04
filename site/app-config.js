// 読み込む部品の置き場所。すべてこのサイトの中に置く（外部の CDN は使わない）。
window.APP_CONFIG = {
  tesseract: {
    script: "vendor/tesseract/tesseract.min.js",
    workerPath: "vendor/tesseract/worker.min.js",
    corePath: "vendor/tesseract/core/",
    langPath: "vendor/tesseract/lang/",
    lang: "jpn",
  },
  // 画像を読めるAI（中継サーバー worker/）。同じサイトの api/ に中継サーバーがある場合だけ使う
  // （Cloudflare Workers 版＝方式A では使える。GitHub Pages 版は api/health が無いので自動で使わない＝送信なし）
  vlm: {
    endpoint: "api",
    turnstileSiteKey: "",    // 空なら中継サーバーの api/health から受け取る（公開してよい値）
    label: "画像を読めるAI（中継サーバーに送信）",
  },
};
