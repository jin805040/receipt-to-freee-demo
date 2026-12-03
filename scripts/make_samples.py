"""架空の領収書テキスト（site/samples/*.txt）から、読み取り試験用の画像を作る（合成データ）。

- フォント: Noto Sans JP（SIL OFL 1.1・台帳 PASS）。画像の生成にだけ使い、site/ には置かない
- 「scan」はまっすぐな白い紙、「photo」は少し傾けて影とぼかしを入れたもの
使い方: uv run python scripts/make_samples.py [フォントのパス]
"""
from __future__ import annotations

import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "site" / "samples"
FONT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(r"C:\Windows\Fonts\NotoSansJP-VF.ttf")


def render(text: str, size: int = 30) -> Image.Image:
    font = ImageFont.truetype(str(FONT), size)
    lines = text.rstrip("\n").splitlines()
    w = 40 + max(int(font.getlength(l)) for l in lines) + 40
    h = 40 + len(lines) * int(size * 1.6) + 40
    img = Image.new("L", (max(w, 520), h), 255)
    d = ImageDraw.Draw(img)
    for i, l in enumerate(lines):
        d.text((40, 40 + i * int(size * 1.6)), l, fill=20, font=font)
    return img


def photo(img: Image.Image, seed: int) -> Image.Image:
    rnd = random.Random(seed)
    bg = Image.new("L", (img.width + 160, img.height + 160), 110)
    bg.paste(img, (80, 80))
    bg = bg.rotate(rnd.uniform(-2.5, 2.5), resample=Image.BICUBIC, fillcolor=110)
    shade = Image.linear_gradient("L").resize(bg.size).point(lambda v: 255 - v // 5)
    bg = Image.composite(bg, Image.new("L", bg.size, 0), shade)
    return bg.filter(ImageFilter.GaussianBlur(0.8))


def main() -> None:
    for i, txt in enumerate(sorted(SAMPLES.glob("*.txt"))):
        img = render(txt.read_text(encoding="utf-8"))
        img.save(SAMPLES / f"{txt.stem}_scan.png", optimize=True)
        photo(img, i).save(SAMPLES / f"{txt.stem}_photo.jpg", quality=85)
        print(txt.stem)


if __name__ == "__main__":
    main()
