"""
Make a 1200x630 social preview card for every page, then point the page's
og:image and twitter:image at it.

    python3 -m venv .venv && .venv/bin/pip install pillow fonttools brotli
    .venv/bin/python scripts/og-images.py

Run it again after adding a page or changing a page's og:title. Cards are
written to public/og/<page-path>.jpg; the home page gets public/og/default.png.
"""

import html
import zlib
import io
import random
import re
from pathlib import Path

from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'og'
ORIGIN = 'https://curbox.app'
W, H = 1200, 630

BG = (10, 14, 13)
FG = (236, 232, 221)
MUTED = (155, 154, 145)
MINT = (134, 215, 196)

SKIP_DIRS = {'node_modules', 'dist', '.git', 'public', 'src', 'plugins', 'scripts'}


def load_font(name: str, size: int, variation: dict | None = None) -> ImageFont.FreeTypeFont:
    """Pillow cannot always read WOFF2, so unpack it to a plain font in memory."""
    tt = TTFont(ROOT / 'public' / 'fonts' / name)
    tt.flavor = None
    buf = io.BytesIO()
    tt.save(buf)
    buf.seek(0)
    font = ImageFont.truetype(buf, size)
    if variation:
        font.set_variation_by_axes([variation['wght']])
    return font


def pages() -> list[Path]:
    found = []
    for p in ROOT.rglob('*.html'):
        rel = p.relative_to(ROOT)
        if rel.parts[0] in SKIP_DIRS:
            continue
        # Not indexed, never shared: the default card is enough.
        if rel.as_posix() == '404.html':
            continue
        found.append(p)
    return sorted(found)


def url_path(p: Path) -> str:
    rel = p.relative_to(ROOT).as_posix()
    if rel == 'index.html':
        return '/'
    if rel.endswith('/index.html'):
        return '/' + rel[: -len('index.html')]
    return '/' + rel


def card_name(path: str) -> str:
    if path == '/':
        return 'default.png'
    slug = path.strip('/').replace('/', '-').replace('.html', '')
    return f'{slug}.jpg'


def meta(s: str, prop: str) -> str | None:
    m = re.search(rf'<meta\s+(?:property|name)="{re.escape(prop)}"\s+content="([^"]*)"', s)
    return html.unescape(m.group(1)) if m else None


def kicker_of(s: str) -> str:
    m = re.search(r'<span class="kicker">(.*?)</span>', s, re.S)
    if not m:
        return 'Curbox'
    text = html.unescape(re.sub(r'<[^>]+>', '', m.group(1)))
    return re.sub(r'\s+', ' ', text).strip()


def wrap(draw: ImageDraw.ImageDraw, text: str, font, width: int) -> list[str]:
    words, lines, line = text.split(), [], ''
    for w in words:
        trial = f'{line} {w}'.strip()
        if draw.textlength(trial, font=font) <= width:
            line = trial
        else:
            if line:
                lines.append(line)
            line = w
    if line:
        lines.append(line)
    return lines


def base_canvas(seed: int) -> Image.Image:
    img = Image.new('RGB', (W, H), BG)
    glow = Image.new('RGB', (W, H), BG)
    gd = ImageDraw.Draw(glow)
    gd.ellipse((W - 520, -360, W + 360, 380), fill=(26, 52, 46))
    glow = glow.filter(ImageFilter.GaussianBlur(120))
    img = Image.blend(img, glow, 0.9)
    d = ImageDraw.Draw(img)
    rnd = random.Random(seed)
    for _ in range(70):
        x, y = rnd.randrange(W), rnd.randrange(H)
        r = rnd.choice((0.8, 1, 1.2, 1.5))
        a = rnd.randint(40, 110)
        c = tuple(int(BG[i] + (FG[i] - BG[i]) * a / 255) for i in range(3))
        d.ellipse((x - r, y - r, x + r, y + r), fill=c)
    return img


def draw_logo(img: Image.Image, x: int, y: int, h: int, color) -> int:
    """The Curbox loop mark, drawn from the same bezier as the SVG logo."""
    scale = h / 734
    pts = []

    def bez(p0, p1, p2, p3, n=40):
        for i in range(n + 1):
            t = i / n
            mt = 1 - t
            pts.append(
                (
                    mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0],
                    mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1],
                )
            )

    bez((406.667, 745.923), (406.667, 915.79), (673.333, 915.79), (673.333, 745.923))
    bez((673.333, 745.923), (673.333, 576.09), (406.667, 508.157), (406.667, 321.292))
    bez((406.667, 321.292), (406.667, 168.458), (673.333, 168.458), (673.333, 321.292))
    bez((673.333, 321.292), (673.333, 508.157), (406.667, 576.093), (406.667, 745.96))
    mapped = [(x + (px - 373) * scale, y + (py - 173) * scale) for px, py in pts]
    big = 4
    layer = Image.new('L', (img.width * big, img.height * big), 0)
    ld = ImageDraw.Draw(layer)
    stroke = max(2, int(66.6667 * scale * big))
    ld.line([(px * big, py * big) for px, py in mapped], fill=255, width=stroke, joint='curve')
    for px, py in (mapped[0], mapped[-1]):
        r = stroke / 2
        ld.ellipse((px * big - r, py * big - r, px * big + r, py * big + r), fill=255)
    layer = layer.resize(img.size, Image.LANCZOS)
    img.paste(Image.new('RGB', img.size, color), (0, 0), layer)
    return int(334 * scale)


def render(title: str, kicker: str, path: str, phone: Image.Image | None, out: Path, home=False):
    img = base_canvas(zlib.crc32(path.encode()))
    d = ImageDraw.Draw(img)
    pad = 72

    text_w = W - pad * 2
    if phone is not None:
        ph_w = 330
        ph = phone.resize((ph_w, int(phone.height * ph_w / phone.width)), Image.LANCZOS)
        fade = Image.linear_gradient('L').resize(ph.size)
        mask = Image.eval(fade, lambda v: 255 if v < 150 else max(0, 255 - (v - 150) * 2.4))
        img.paste(ph, (W - ph_w - 56, 110), mask)
        text_w = W - pad - ph_w - 56 - 48

    # Logo and wordmark.
    lw = draw_logo(img, pad, 58, 44, FG)
    word = load_font('coolvetica.woff2', 40)
    d.text((pad + lw + 12, 56), 'Curbox', font=word, fill=FG)

    # Kicker.
    mono = load_font('space-mono-700.woff2', 20)
    k = kicker.upper()[:60]
    d.ellipse((pad, 168, pad + 12, 180), fill=MINT)
    d.text((pad + 24, 161), k, font=mono, fill=MINT)

    # Title, sized to fit in at most four lines.
    if home:
        tf = load_font('coolvetica.woff2', 78)
        d.text((pad, 205), 'Block the apps that', font=tf, fill=FG)
        d.text((pad, 286), 'waste your time.', font=tf, fill=MINT)
    else:
        for size in (84, 76, 68, 60, 54, 48):
            tf = load_font('coolvetica.woff2', size)
            lines = wrap(d, title, tf, text_w)
            if len(lines) <= 4 and size * 1.02 * len(lines) <= 330:
                break
        y = 212
        for line in lines[:4]:
            d.text((pad, y), line, font=tf, fill=FG)
            y += int(size * 1.02)

    # Footer line.
    small = load_font('inter-var-latin.woff2', 24, {'wght': 500})
    d.text((pad, H - 78), 'curbox.app', font=small, fill=FG)
    tag = 'Free · Open source · No ads · Android'
    d.text((pad + d.textlength('curbox.app', font=small) + 28, H - 78), tag, font=small, fill=MUTED)
    d.rectangle((0, H - 8, W, H), fill=MINT)

    out.parent.mkdir(parents=True, exist_ok=True)
    if out.suffix == '.png':
        img.save(out, optimize=True)
    else:
        img.save(out, quality=84, optimize=True, progressive=True)


def set_meta(s: str, prop: str, value: str, after: str) -> str:
    attr = 'name' if prop.startswith('twitter:') else 'property'
    tag = f'<meta {attr}="{prop}" content="{html.escape(value, quote=True)}">'
    pat = rf'<meta\s+{attr}="{re.escape(prop)}"\s+content="[^"]*"\s*/?>'
    if re.search(pat, s):
        return re.sub(pat, tag, s, count=1)
    anchor = re.search(rf'<meta\s+(?:property|name)="{re.escape(after)}"\s+content="[^"]*"\s*/?>', s)
    if not anchor:
        return s
    indent = re.search(r'\n([ \t]*)' + re.escape(anchor.group(0)), s)
    pre = indent.group(1) if indent else '    '
    return s[: anchor.end()] + f'\n{pre}{tag}' + s[anchor.end():]


def main():
    phone_src = ROOT / 'public' / 'screens' / 'hero-phone-900.webp'
    phone = Image.open(phone_src).convert('RGB') if phone_src.exists() else None
    count = 0
    for p in pages():
        s = p.read_text()
        if 'og:title' not in s:
            continue
        path = url_path(p)
        title = meta(s, 'og:title') or re.search(r'<title>(.*?)</title>', s).group(1)
        title = re.sub(r'\s*[·|]\s*Curbox\s*$', '', title)
        title = re.sub(r'^\s*Curbox\s*[·|]\s*', '', title)
        name = card_name(path)
        render(title, kicker_of(s), path, phone if path in ('/', '/download.html', '/features.html') else None, OUT / name, home=path == '/')
        url = f'{ORIGIN}/og/{name}'
        alt = f'{title}: Curbox, the free open source app blocker for Android'
        s2 = set_meta(s, 'og:image', url, 'og:url')
        s2 = set_meta(s2, 'og:image:width', '1200', 'og:image')
        s2 = set_meta(s2, 'og:image:height', '630', 'og:image:width')
        s2 = set_meta(s2, 'og:image:alt', alt, 'og:image:height')
        s2 = set_meta(s2, 'twitter:image', url, 'twitter:description')
        s2 = set_meta(s2, 'twitter:image:alt', alt, 'twitter:image')
        if s2 != s:
            p.write_text(s2)
        count += 1
    print(f'{count} cards written to {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
