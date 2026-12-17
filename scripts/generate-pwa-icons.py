#!/usr/bin/env python
"""Generate PWA icons from public/favicon.svg using headless Chrome.

Outputs (public/):
  pwa-192.png, pwa-512.png            — "any" icons: exact favicon.svg look (rounded dark tile)
  pwa-maskable-192.png, -512.png      — full-bleed dark bg, artwork scaled into central 80% safe zone
  apple-touch-icon.png (180)          — full-bleed square, artwork at 100% (iOS applies its own mask)
"""
import os, subprocess, tempfile, shutil
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / "public"
CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"

FAVICON = (PUB / "favicon.svg").read_text(encoding="utf-8").strip()
SVG_INNER = FAVICON[FAVICON.index(">") + 1 : FAVICON.rindex("</svg>")]

# artwork scaled to 80% and centred on a full-bleed dark square (maskable safe zone)
MASKABLE = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#111"/>
  <g transform="translate(6.4 6.4) scale(0.8)">{SVG_INNER}</g>
</svg>"""

# full-bleed square, artwork at 100% (no rounded corners — OS masks it)
SQUARE = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="#111"/>
  <rect x="0" y="56" width="64" height="8" fill="#ff00ff"/>
  <text x="32" y="44" font-family="Arial,sans-serif" font-size="36" font-weight="900" text-anchor="middle" fill="#ffff00">K</text>
</svg>"""


CANVAS = 512  # headless Chrome refuses to lay out below ~500px, so always render 512 and downscale


def render(svg_markup: str, out_size: int, out_path: Path, transparent: bool):
    tmp = Path(tempfile.mkdtemp(prefix="pwaicon_"))
    try:
        html = tmp / "icon.html"
        html.write_text(
            "<!doctype html><meta charset='utf-8'>"
            "<style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}"
            "svg{display:block;width:100vw;height:100vh}</style>" + svg_markup,
            encoding="utf-8",
        )
        png = tmp / "shot.png"
        args = [
            CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars",
            "--force-device-scale-factor=1", f"--window-size={CANVAS},{CANVAS}",
            f"--screenshot={png}",
        ]
        if transparent:
            args.append("--default-background-color=00000000")
        args.append(html.as_uri())
        subprocess.run(args, check=True, capture_output=True, timeout=90)
        im = Image.open(png).convert("RGBA")
        if im.size != (CANVAS, CANVAS):
            raise SystemExit(f"unexpected screenshot size {im.size} for {out_path.name}")
        if out_size != CANVAS:
            im = im.resize((out_size, out_size), Image.Resampling.LANCZOS)
        im.save(out_path, optimize=True)
        print("wrote", out_path.relative_to(ROOT), im.size)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    # "any" icons: exact favicon.svg rendering (transparent corners from rx=8)
    render(FAVICON, 512, PUB / "pwa-512.png", transparent=True)
    render(FAVICON, 192, PUB / "pwa-192.png", transparent=True)
    # maskable: full-bleed dark, artwork inside central 80% safe zone
    render(MASKABLE, 512, PUB / "pwa-maskable-512.png", transparent=False)
    render(MASKABLE, 192, PUB / "pwa-maskable-192.png", transparent=False)
    # apple touch icon: full-bleed square, artwork at 100%
    render(SQUARE, 180, PUB / "apple-touch-icon.png", transparent=False)
