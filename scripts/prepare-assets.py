#!/usr/bin/env python3
"""Prepare NightOwl Chrome Extension image & audio assets from local source art.

Read-only from F:\\claude code data\\claude-owl; writes ONLY inside this
isolated Chrome Extension project root.
"""
from __future__ import annotations

import shutil
from pathlib import Path
from PIL import Image

SOURCE_ROOT = Path(r"F:\claude code data\claude-owl")
SOURCE_OWL_DIR = SOURCE_ROOT / "assets" / "owl" / "final"
SOURCE_ICO = SOURCE_ROOT / "app" / "claude_owl.ico"
SOURCE_SOUND = SOURCE_ROOT / "assets" / "sounds" / "trial" / "A_clear_bright.wav"
SOURCE_CREDITS = SOURCE_ROOT / "assets" / "sounds" / "CREDITS.md"

PROJECT_ROOT = Path(__file__).resolve().parent.parent
OUT_OWL_DIR = PROJECT_ROOT / "assets" / "owl"
OUT_ICONS_DIR = PROJECT_ROOT / "icons"
OUT_SOUNDS_DIR = PROJECT_ROOT / "assets" / "sounds"
OUT_CREDITS = PROJECT_ROOT / "CREDITS.md"

COLORS = ("navy", "orange", "red", "gray")
POSES = (
    "01_idle",
    "04_tired",
    "05_fly_up",
    "05_fly_down",
    "06_hoot",
    "07_sleep",
    "08_bedtime_v2",
    "09_blink",
    "10_energy_full",
    "13_alarm",
    "14_fly_glide",
    "15_fly_front",
    "16_fly_flare",
)

POSE_SIZES = {
    "08_bedtime_v2": 480,
    "13_alarm": 384,
}
DEFAULT_POSE_SIZE = 256
WEBP_QUALITY = 86

ICON_SIZES = (16, 32, 48, 128)


def prepare_owl_sprites() -> tuple[int, int]:
    """Convert 13 poses x 4 colors into compact RGBA WebP sprites."""
    count = 0
    total_bytes = 0

    for color in COLORS:
        color_dir = OUT_OWL_DIR / color
        color_dir.mkdir(parents=True, exist_ok=True)
        for pose in POSES:
            src = SOURCE_OWL_DIR / f"{pose}_{color}.png"
            if not src.exists():
                raise FileNotFoundError(f"Missing source sprite: {src}")
            dst = color_dir / f"{pose}.webp"
            target_px = POSE_SIZES.get(pose, DEFAULT_POSE_SIZE)
            with Image.open(src) as img:
                rgba = img.convert("RGBA")
                resized = rgba.resize((target_px, target_px), Image.Resampling.LANCZOS)
                resized.save(
                    dst,
                    format="WEBP",
                    quality=WEBP_QUALITY,
                    method=6,
                )
            total_bytes += dst.stat().st_size
            count += 1

    return count, total_bytes


def prepare_icons() -> list[tuple[str, tuple[int, int], int]]:
    """Generate exact-pixel PNG extension icons (16/32/48/128)."""
    OUT_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    results: list[tuple[str, tuple[int, int], int]] = []

    if SOURCE_ICO.exists():
        # Open the highest-resolution 256x256 frame in the ICO for crisp downsampling
        with Image.open(SOURCE_ICO) as ico:
            master = ico.convert("RGBA")
    else:
        with Image.open(SOURCE_OWL_DIR / "01_idle_navy.png") as img:
            master = img.convert("RGBA")

    for px in ICON_SIZES:
        dst = OUT_ICONS_DIR / f"icon-{px}.png"
        resized = master.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(dst, format="PNG", optimize=True)
        with Image.open(dst) as check:
            assert check.size == (px, px), f"Icon {dst} size mismatch: {check.size}"
            results.append((dst.name, check.size, dst.stat().st_size))

    return results


def prepare_audio_and_credits() -> tuple[int, int]:
    """Copy open-source owl hoot audio and CC BY-SA 4.0 credits."""
    OUT_SOUNDS_DIR.mkdir(parents=True, exist_ok=True)
    if not SOURCE_SOUND.exists():
        raise FileNotFoundError(f"Missing source sound: {SOURCE_SOUND}")
    if not SOURCE_CREDITS.exists():
        raise FileNotFoundError(f"Missing source credits: {SOURCE_CREDITS}")

    dst_sound = OUT_SOUNDS_DIR / "hoot.wav"
    shutil.copy2(SOURCE_SOUND, dst_sound)

    original_credits = SOURCE_CREDITS.read_text(encoding="utf-8")
    header = (
        "# NightOwl Chrome Extension — Assets & Audio Credits\n\n"
        "- `assets/sounds/hoot.wav` is copied from `A_clear_bright.wav` (edited from "
        "*Strix varia - Barred Owl XC457078.mp3* / 橫斑林鴞 by **Rob Porter**, "
        "Wikimedia Commons / xeno-canto, licensed under **CC BY-SA 4.0**: "
        "https://creativecommons.org/licenses/by-sa/4.0/).\n"
        "- Original audio source details preserved verbatim below:\n\n"
        "---\n\n"
    )
    OUT_CREDITS.write_text(header + original_credits, encoding="utf-8")
    return dst_sound.stat().st_size, OUT_CREDITS.stat().st_size


def main() -> None:
    sprite_count, sprite_bytes = prepare_owl_sprites()
    icons = prepare_icons()
    sound_bytes, credits_bytes = prepare_audio_and_credits()

    print(f"Owl WebP sprites: {sprite_count} files, {sprite_bytes / (1024 * 1024):.2f} MB ({sprite_bytes:,} bytes)")
    print("Icons:")
    for name, size, nbytes in icons:
        print(f"  - {name}: {size[0]}x{size[1]} ({nbytes:,} bytes)")
    print(f"Audio: assets/sounds/hoot.wav ({sound_bytes:,} bytes)")
    print(f"Credits: CREDITS.md ({credits_bytes:,} bytes)")


if __name__ == "__main__":
    main()
