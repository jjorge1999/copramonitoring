# Draws the app icon (a half coconut, the copra, on the app green) and writes
# every size the app needs. Run from apps/web/public/icons with Python and Pillow:
#   python3 ../../../../docs/make-icons.py
# then move favicon.ico up one folder. preview.png is a sheet to look at.
from PIL import Image, ImageDraw
S = 2048  # drawn large, then scaled down for smooth edges
GREEN = (30, 107, 60, 255)
SHELL = (122, 74, 38, 255)
SHELL_DARK = (94, 55, 27, 255)
MEAT = (255, 250, 240, 255)
INNER = (240, 229, 204, 255)

def art(rounded: bool) -> Image.Image:
    img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.22), fill=GREEN)
    else:
        d.rectangle([0, 0, S, S], fill=GREEN)
    cx, R = S // 2, int(S * 0.35)
    cy = S // 2 - R // 2  # the cut edge; the bowl hangs below it, so the mark is centred
    def half(r, fill):
        d.pieslice([cx - r, cy - r, cx + r, cy + r], 0, 180, fill=fill)
    half(R, SHELL)
    # a darker band low on the shell, for depth
    d.chord([cx - R, cy - R, cx + R, cy + R], 40, 140, fill=SHELL_DARK)
    half(int(R * 0.80), MEAT)
    half(int(R * 0.60), INNER)
    # the cut edge: one clean cream line across the top
    t = int(S * 0.018)
    d.rounded_rectangle([cx - R, cy - t, cx + R, cy + t], radius=t, fill=MEAT)
    return img

def save(img, size, name):
    img.resize((size, size), Image.LANCZOS).save(name)

rounded, full = art(True), art(False)
for s in (72, 96, 128, 144, 152, 192, 384, 512):
    save(rounded, s, f'icon-{s}x{s}.png')
for s in (192, 512):
    save(full, s, f'maskable-{s}x{s}.png')
save(full, 180, 'apple-touch-icon.png')
rounded.resize((256, 256), Image.LANCZOS).save('favicon.ico', sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
save(rounded, 1024, 'preview-1024.png')
# a preview sheet: the icon on a light and a dark home screen, and at small sizes
sheet = Image.new('RGBA', (1200, 520), (245, 244, 240, 255))
dk = Image.new('RGBA', (600, 520), (28, 28, 30, 255)); sheet.paste(dk, (600, 0))
for x0 in (0, 600):
    big = rounded.resize((260, 260), Image.LANCZOS); sheet.alpha_composite(big, (x0 + 40, 60))
    mid = rounded.resize((120, 120), Image.LANCZOS); sheet.alpha_composite(mid, (x0 + 340, 60))
    sm = rounded.resize((60, 60), Image.LANCZOS); sheet.alpha_composite(sm, (x0 + 340, 220))
    tiny = rounded.resize((32, 32), Image.LANCZOS); sheet.alpha_composite(tiny, (x0 + 440, 234))
    circ = Image.new('L', (200, 200), 0); ImageDraw.Draw(circ).ellipse([0, 0, 199, 199], fill=255)
    m = full.resize((200, 200), Image.LANCZOS); m.putalpha(circ); sheet.alpha_composite(m, (x0 + 340, 300))
sheet.convert('RGB').save('preview.png')
