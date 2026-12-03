// 読み込む部品の置き場所。すべてこのサイトの中に置く（外部の CDN は使わない）。
window.APP_CONFIG = {
  tesseract: {
    script: "vendor/tesseract/tesseract.min.js",
    workerPath: "vendor/tesseract/worker.min.js",
    corePath: "vendor/tesseract/core/",
    langPath: "vendor/tesseract/lang/",
    lang: "jpn",
  },
  // 架空の領収書（合成データ）。OCR が使えるときは画像を読み取り、使えないときは記録済みのテキストを使う
  samples: [
    { label: "スーパー（8%と10%）", image: "samples/mixed_scan.png", text: "samples/mixed.txt" },
    { label: "同・写真風", image: "samples/mixed_photo.jpg", text: "samples/mixed.txt" },
    { label: "手書き風の領収書", image: "samples/handwritten_scan.png", text: "samples/handwritten.txt" },
    { label: "同・写真風", image: "samples/handwritten_photo.jpg", text: "samples/handwritten.txt" },
    { label: "タクシー", image: "samples/taxi_scan.png", text: "samples/taxi.txt" },
    { label: "同・写真風", image: "samples/taxi_photo.jpg", text: "samples/taxi.txt" },
  ],
};
