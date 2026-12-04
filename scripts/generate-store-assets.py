r"""
Generate polished Chrome Web Store graphics for NightOwl under store-assets/.

Produces:
  - store-assets/store-icon-128.png         (128x128 RGBA PNG, CWS icon guidelines)
  - store-assets/small-promo-440x280.png    (440x280 24-bit RGB PNG, NO alpha)
  - store-assets/marquee-promo-1400x560.png (1400x560 24-bit RGB PNG, NO alpha)

Optionally validates/converts live screenshots in store-assets/screenshots/ to
exact 1280x800 24-bit RGB (no alpha) PNGs when invoked with --verify-screenshots.

Does NOT touch F:\claude code data\claude-owl. Reads only from this project root.
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PROJECT_ROOT = Path(__file__).resolve().parent.parent
STORE_ASSETS_DIR = PROJECT_ROOT / "store-assets"
SCREENSHOTS_DIR = STORE_ASSETS_DIR / "screenshots"
OWL_DIR = PROJECT_ROOT / "assets" / "owl"
ICON_128_PATH = PROJECT_ROOT / "icons" / "icon-128.png"


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\msjhbd.ttc",
            r"C:\Windows\Fonts\arialbd.ttf",
        ]
        if bold
        else [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\msjh.ttc",
            r"C:\Windows\Fonts\arial.ttf",
        ]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def make_vertical_gradient(width: int, height: int, top_rgb: tuple[int, int, int], bottom_rgb: tuple[int, int, int]) -> Image.Image:
    img = Image.new("RGB", (width, height))
    pixels = img.load()
    for y in range(height):
        t = y / max(1, height - 1)
        r = int(top_rgb[0] + (bottom_rgb[0] - top_rgb[0]) * t)
        g = int(top_rgb[1] + (bottom_rgb[1] - top_rgb[1]) * t)
        b = int(top_rgb[2] + (bottom_rgb[2] - top_rgb[2]) * t)
        for x in range(width):
            pixels[x, y] = (r, g, b)
    return img


def draw_starfield(draw: ImageDraw.ImageDraw, width: int, height: int, seed_step: int = 1) -> None:
    coords = [
        (0.08, 0.16, 2), (0.19, 0.11, 1), (0.31, 0.22, 2), (0.45, 0.12, 1),
        (0.58, 0.18, 2), (0.72, 0.10, 2), (0.86, 0.15, 1), (0.93, 0.26, 2),
        (0.14, 0.82, 1), (0.28, 0.88, 2), (0.64, 0.84, 1), (0.81, 0.86, 2),
        (0.91, 0.72, 1), (0.05, 0.52, 1), (0.52, 0.07, 2), (0.39, 0.90, 1),
    ]
    for idx, (fx, fy, rad) in enumerate(coords):
        if idx % seed_step != 0:
            continue
        cx = int(fx * width)
        cy = int(fy * height)
        color = (226, 232, 240) if rad > 1 else (148, 163, 184)
        draw.ellipse((cx - rad, cy - rad, cx + rad, cy + rad), fill=color)


def draw_crescent_moon(base: Image.Image, cx: int, cy: int, radius: int, color=(253, 224, 71)) -> None:
    overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(overlay)
    # Soft glow
    glow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse((cx - radius * 2, cy - radius * 2, cx + radius * 2, cy + radius * 2), fill=(253, 224, 71, 45))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=radius // 2))
    base.paste(glow, (0, 0), glow)

    # Crescent
    d.ellipse((cx - radius, cy - radius, cx + radius, cy + radius), fill=(*color, 255))
    offset = int(radius * 0.42)
    cut = Image.new("RGBA", base.size, (0, 0, 0, 0))
    cd = ImageDraw.Draw(cut)
    cd.ellipse((cx - radius + offset, cy - radius - int(radius * 0.18), cx + radius + offset, cy + radius - int(radius * 0.18)), fill=(0, 0, 0, 255))
    # Subtract cut mask from overlay alpha
    ov_a = overlay.split()[3]
    cut_a = cut.split()[3]
    final_a = Image.eval(ov_a, lambda v: v)
    ov_px = final_a.load()
    cut_px = cut_a.load()
    for y in range(max(0, cy - radius - 4), min(base.height, cy + radius + 4)):
        for x in range(max(0, cx - radius - 4), min(base.width, cx + radius + 4)):
            if cut_px[x, y] > 0:
                ov_px[x, y] = 0
    overlay.putalpha(final_a)
    base.paste(overlay, (0, 0), overlay)


def load_owl_sprite(color: str, pose: str, target_height: int) -> Image.Image:
    sprite_path = OWL_DIR / color / f"{pose}.webp"
    if not sprite_path.exists():
        raise FileNotFoundError(f"Expected owl sprite not found: {sprite_path}")
    img = Image.open(sprite_path).convert("RGBA")
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    w, h = img.size
    scale = target_height / max(1, h)
    new_size = (max(1, int(round(w * scale))), target_height)
    return img.resize(new_size, Image.Resampling.LANCZOS)


def paste_with_soft_glow(base: Image.Image, sprite: Image.Image, center_x: int, center_y: int, glow_rgba: tuple[int, int, int, int]) -> None:
    glow_rad = max(sprite.width, sprite.height) // 2 + 12
    glow = Image.new("RGBA", base.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse(
        (center_x - glow_rad, center_y - glow_rad, center_x + glow_rad, center_y + glow_rad),
        fill=glow_rgba,
    )
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(8, glow_rad // 3)))
    base.paste(glow, (0, 0), glow)

    x = center_x - sprite.width // 2
    y = center_y - sprite.height // 2
    base.paste(sprite, (x, y), sprite)


def draw_pill(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, font: ImageFont.ImageFont, bg: tuple[int, int, int], fg: tuple[int, int, int], border: tuple[int, int, int] | None = None, pad_x: int = 12, pad_y: int = 6) -> int:
    bbox = draw.textbbox((0, 0), text, font=font)
    tw = bbox[2] - bbox[0]
    th = bbox[3] - bbox[1]
    w = tw + pad_x * 2
    h = th + pad_y * 2
    draw.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=bg, outline=border, width=1 if border else 0)
    draw.text((x + pad_x, y + pad_y - bbox[1]), text, font=font, fill=fg)
    return w


def generate_store_icon() -> Path:
    """128x128 RGBA PNG following CWS icon guidelines (96x96 artwork + 16px safe padding)."""
    out = STORE_ASSETS_DIR / "store-icon-128.png"
    canvas = Image.new("RGBA", (128, 128), (0, 0, 0, 0))

    # Subtle rounded midnight badge (96x96 centered with 16px margin)
    badge = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge)
    bd.rounded_rectangle((14, 14, 114, 114), radius=24, fill=(22, 34, 62, 255), outline=(96, 165, 250, 120), width=2)
    canvas.paste(badge, (0, 0), badge)

    if (OWL_DIR / "navy" / "01_idle.webp").exists():
        owl = load_owl_sprite("navy", "01_idle", target_height=88)
        canvas.paste(owl, (64 - owl.width // 2, 64 - owl.height // 2 + 2), owl)
    elif ICON_128_PATH.exists():
        src = Image.open(ICON_128_PATH).convert("RGBA").resize((96, 96), Image.Resampling.LANCZOS)
        canvas.paste(src, (16, 16), src)
    else:
        raise FileNotFoundError("Neither assets/owl/navy/01_idle.webp nor icons/icon-128.png exists yet.")

    canvas.save(out, format="PNG", optimize=True)
    return out


def generate_small_promo() -> Path:
    """440x280 24-bit RGB PNG (NO alpha)."""
    out = STORE_ASSETS_DIR / "small-promo-440x280.png"
    base = make_vertical_gradient(440, 280, (15, 23, 46), (30, 46, 86))
    draw = ImageDraw.Draw(base)
    draw_starfield(draw, 440, 280, seed_step=1)
    draw_crescent_moon(base, cx=390, cy=48, radius=18)

    owl = load_owl_sprite("navy", "01_idle", target_height=176)
    paste_with_soft_glow(base, owl, center_x=108, center_y=148, glow_rgba=(96, 165, 250, 70))

    draw = ImageDraw.Draw(base)
    f_title = load_font(36, bold=True)
    f_sub = load_font(16, bold=False)
    f_pill = load_font(13, bold=True)

    draw.text((202, 56), "NightOwl", font=f_title, fill=(248, 250, 252))
    draw.text((204, 102), "AI Usage Companion", font=f_sub, fill=(191, 219, 254))
    draw.text((204, 124), "& Bedtime Reminder", font=f_sub, fill=(191, 219, 254))

    # Three color-theme dots representing quota levels (navy/orange/red)
    dot_y = 166
    for idx, rgb in enumerate([(59, 130, 246), (232, 116, 42), (198, 42, 50)]):
        dx = 208 + idx * 20
        draw.ellipse((dx - 6, dot_y - 6, dx + 6, dot_y + 6), fill=rgb, outline=(248, 250, 252), width=1)
    draw.text((272, 157), "5h & 7d Quota", font=f_pill, fill=(226, 232, 240))

    draw_pill(draw, 202, 196, "Custom Bedtime", f_pill, bg=(30, 58, 138), fg=(224, 242, 254), border=(96, 165, 250))
    draw_pill(draw, 202, 230, "Resizable · 100% Local", f_pill, bg=(22, 34, 62), fg=(203, 213, 225), border=(71, 85, 105))

    rgb_final = base.convert("RGB")
    rgb_final.save(out, format="PNG", optimize=True)
    return out


def generate_marquee_promo() -> Path:
    """1400x560 24-bit RGB PNG (NO alpha)."""
    out = STORE_ASSETS_DIR / "marquee-promo-1400x560.png"
    base = make_vertical_gradient(1400, 560, (12, 20, 42), (28, 44, 84))
    draw = ImageDraw.Draw(base)
    draw_starfield(draw, 1400, 560, seed_step=1)
    draw_crescent_moon(base, cx=1290, cy=96, radius=34)

    # Subtle horizon hill curve
    hill = Image.new("RGBA", (1400, 560), (0, 0, 0, 0))
    hd = ImageDraw.Draw(hill)
    hd.ellipse((-120, 420, 1520, 760), fill=(15, 23, 42, 180))
    base.paste(hill, (0, 0), hill)

    # Showcase 3 owl moods/colors on the right side
    owl_orange = load_owl_sprite("orange", "06_hoot", target_height=220)
    owl_bedtime = load_owl_sprite("navy", "08_bedtime_v2", target_height=250)
    owl_main = load_owl_sprite("navy", "01_idle", target_height=310)

    paste_with_soft_glow(base, owl_orange, center_x=885, center_y=332, glow_rgba=(232, 116, 42, 65))
    paste_with_soft_glow(base, owl_bedtime, center_x=1250, center_y=322, glow_rgba=(250, 204, 21, 55))
    paste_with_soft_glow(base, owl_main, center_x=1068, center_y=298, glow_rgba=(96, 165, 250, 85))

    draw = ImageDraw.Draw(base)
    f_kicker = load_font(20, bold=True)
    f_title = load_font(76, bold=True)
    f_sub = load_font(25, bold=False)
    f_pill = load_font(20, bold=True)
    f_foot = load_font(18, bold=False)

    draw.text((84, 88), "CHROME COMPANION EXTENSION", font=f_kicker, fill=(147, 197, 253))
    draw.text((80, 122), "NightOwl", font=f_title, fill=(248, 250, 252))
    draw.text((84, 218), "AI Usage Companion & Customizable Bedtime Reminder", font=f_sub, fill=(203, 213, 225))

    # Feature pills row 1 & 2
    px = 84
    w1 = draw_pill(draw, px, 290, "Live 5h & Weekly Quota", f_pill, bg=(30, 58, 138), fg=(224, 242, 254), border=(96, 165, 250), pad_x=18, pad_y=10)
    draw_pill(draw, px + w1 + 14, 290, "Custom Bedtime & Breaks", f_pill, bg=(30, 58, 138), fg=(224, 242, 254), border=(96, 165, 250), pad_x=18, pad_y=10)

    w3 = draw_pill(draw, px, 352, "Resizable Floating Owl", f_pill, bg=(22, 34, 62), fg=(226, 232, 240), border=(100, 116, 139), pad_x=18, pad_y=10)
    draw_pill(draw, px + w3 + 14, 352, "100% Local & Private", f_pill, bg=(22, 34, 62), fg=(226, 232, 240), border=(100, 116, 139), pad_x=18, pad_y=10)

    # Quota color legend bar
    legend_y = 454
    items = [
        ((59, 130, 246), "Calm (<=40%)"),
        ((232, 116, 42), "Active (41-70%)"),
        ((198, 42, 50), "High (71-95%)"),
        ((245, 184, 65), "Limit (>95%)"),
    ]
    lx = 84
    for rgb, label in items:
        draw.ellipse((lx, legend_y + 3, lx + 16, legend_y + 19), fill=rgb, outline=(248, 250, 252), width=1)
        draw.text((lx + 24, legend_y), label, font=f_foot, fill=(203, 213, 225))
        bbox = draw.textbbox((0, 0), label, font=f_foot)
        lx += (bbox[2] - bbox[0]) + 46

    rgb_final = base.convert("RGB")
    rgb_final.save(out, format="PNG", optimize=True)
    return out


def verify_and_normalize_screenshots() -> None:
    """Ensure all PNGs in store-assets/screenshots/ are exact 1280x800 24-bit RGB (no alpha)."""
    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
    files = sorted(SCREENSHOTS_DIR.glob("*.png"))
    if not files:
        print(f"No PNG screenshots found in {SCREENSHOTS_DIR} yet.")
        return
    for path in files:
        img = Image.open(path)
        changed = False
        if img.size != (1280, 800):
            img = img.resize((1280, 800), Image.Resampling.LANCZOS)
            changed = True
        if img.mode != "RGB":
            bg = Image.new("RGB", img.size, (15, 23, 42))
            if img.mode == "RGBA":
                bg.paste(img, mask=img.split()[3])
            else:
                bg.paste(img.convert("RGB"))
            img = bg
            changed = True
        if changed:
            img.save(path, format="PNG", optimize=True)
            print(f"Normalized screenshot to 1280x800 24-bit RGB: {path.name}")
        else:
            print(f"OK (1280x800 RGB): {path.name}")


def verify_output(path: Path, expected_size: tuple[int, int], expected_mode: str) -> None:
    with Image.open(path) as img:
        if img.size != expected_size:
            raise AssertionError(f"{path.name}: expected {expected_size}, got {img.size}")
        if img.mode != expected_mode:
            raise AssertionError(f"{path.name}: expected mode {expected_mode}, got {img.mode}")
        size_kb = path.stat().st_size / 1024
        print(f"Generated {path.relative_to(PROJECT_ROOT)} ({img.size[0]}x{img.size[1]}, {img.mode}, {size_kb:.1f} KB)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate NightOwl Chrome Web Store graphics.")
    parser.add_argument("--verify-screenshots", action="store_true", help="Validate/normalize store-assets/screenshots/*.png to 1280x800 24-bit RGB.")
    args = parser.parse_args()

    STORE_ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)

    icon_path = generate_store_icon()
    verify_output(icon_path, (128, 128), "RGBA")

    small_path = generate_small_promo()
    verify_output(small_path, (440, 280), "RGB")

    marquee_path = generate_marquee_promo()
    verify_output(marquee_path, (1400, 560), "RGB")

    if args.verify_screenshots:
        verify_and_normalize_screenshots()


if __name__ == "__main__":
    main()
