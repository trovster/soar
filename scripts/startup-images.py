"""Regenerates the iOS launch images (public/assets/startup/) and prints the <link> tags for index.html.
They match the page before the first frame is drawn: the background gradient and the logo from src/style.css, so launch runs into the title.
Needs Pillow: python3 scripts/startup-images.py"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public/assets/startup'
# The background of :root in src/style.css.
STOPS = [(0, 0x5B83A6), (.45, 0xA9B3B4), (.62, 0xFFD19A), (.625, 0xB49A55), (1, 0x6D7F3F)]
# (css width, css height, pixel ratio)
DEVICES = [
    (440, 956, 3), (402, 874, 3), (430, 932, 3), (393, 852, 3), (428, 926, 3), (390, 844, 3),
    (375, 812, 3), (414, 896, 3), (414, 896, 2), (375, 667, 2), (414, 736, 3),
    (820, 1180, 2), (834, 1194, 2), (834, 1112, 2), (768, 1024, 2), (1024, 1366, 2),
]
# brand/logo.png is the logo at font-size 260px and 2x, with 30px of padding (scripts/artwork.mjs).
logo = Image.open(ROOT / 'brand/logo.png').convert('RGBA')


def clamp(low, value, high):
    return max(low, min(value, high))


def colour(t):
    for (a, ca), (b, cb) in zip(STOPS, STOPS[1:]):
        if t <= b:
            k = (t - a) / (b - a)
            return tuple(round(((ca >> s) & 255) * (1 - k) + ((cb >> s) & 255) * k) for s in (16, 8, 0))


OUT.mkdir(parents=True, exist_ok=True)
links = []
for w, h, r in DEVICES:
    for orient, (cw, ch) in (('portrait', (w, h)), ('landscape', (h, w))):
        pw, ph = cw * r, ch * r
        column = Image.new('RGB', (1, ph))
        column.putdata([colour(y / (ph - 1)) for y in range(ph)])
        img = column.resize((pw, ph))
        size = clamp(72, min(cw * .21, ch * .30), 260)  # .logo --size
        safe = 0 if orient == 'landscape' and r == 3 else 24 if w >= 768 else 20 if h < 800 else 59
        k = size / 260
        lg = logo.resize((round(logo.width / 2 * k * r), round(logo.height / 2 * k * r)), Image.LANCZOS)
        top = clamp(20, ch * .13, 150) + safe - 30 * k
        img.paste(lg, ((pw - lg.width) // 2, round(top * r)), lg)
        name = f'{pw}x{ph}.png'
        img.save(OUT / name, optimize=True)
        links.append(
            f'    <link rel="apple-touch-startup-image" href="%BASE_URL%assets/startup/{name}" '
            f'media="(device-width: {w}px) and (device-height: {h}px) and (-webkit-device-pixel-ratio: {r}) and (orientation: {orient})" />'
        )
print('\n'.join(links))
