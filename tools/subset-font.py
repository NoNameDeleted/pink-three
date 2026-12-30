#!/usr/bin/env python3
"""Shrink the pixel font in the build to the glyphs the game actually needs.

The TTF ships with ~670 glyphs (Latin Extended, Greek, math symbols...), while
the game uses Cyrillic + Latin + digits only. Subsetting drops the unused
outlines: 106 KB -> ~28 KB, with identical rendering.

The character set is collected on every build from the data files, the scene
and the script strings, so new author names are picked up automatically. On
top of that a safe base set (ASCII + Cyrillic + common typography) is always
kept.
"""

import glob
import json
import os
import sys

try:
    from fontTools import subset
except ImportError:  # fontTools is optional: the build must still succeed
    print("subset-font: fontTools not installed, skipping")
    sys.exit(0)

FONT_NAME = "OSPixelSansRus.ttf"
# Sources whose text may end up on screen.
TEXT_SOURCES = [
    "assets/resources/peopledata.json",
    "assets/resources/toydata.json",
    "assets/main.scene",
    "assets/scripts/*.ts",
]

# Always kept, even if not used yet: printable ASCII, Cyrillic, typography.
BASE_RANGES = [
    (0x20, 0x7E),
    (0x410, 0x44F),
    (0x401, 0x401),
    (0x451, 0x451),
]
BASE_CHARS = "«»—–…№±°’“”"


def collect_chars(project_dir):
    chars = set()
    for pattern in TEXT_SOURCES:
        for path in glob.glob(os.path.join(project_dir, pattern)):
            try:
                with open(path, "r", encoding="utf-8", errors="ignore") as handle:
                    chars.update(handle.read())
            except OSError:
                continue
    for first, last in BASE_RANGES:
        chars.update(chr(code) for code in range(first, last + 1))
    chars.update(BASE_CHARS)
    return {ch for ch in chars if ch.isprintable() and ch != " " or ch == " "}


def find_built_fonts(build_dir):
    found = []
    for root, _dirs, files in os.walk(build_dir):
        if FONT_NAME in files:
            found.append(os.path.join(root, FONT_NAME))
    return found


def main():
    project_dir = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), ".."))
    platform = os.environ.get("PLATFORM", "web-mobile")
    build_dir = os.path.join(project_dir, "build", platform, "assets")
    source = os.path.join(project_dir, "assets", "resources", FONT_NAME)

    targets = find_built_fonts(build_dir)
    if not targets:
        print(f"subset-font: no built {FONT_NAME} in {build_dir}, skipping")
        return
    if not os.path.exists(source):
        print(f"subset-font: {source} not found, skipping")
        return

    chars = collect_chars(project_dir)
    codepoints = sorted({ord(ch) for ch in chars if ord(ch) > 0x1F})

    options = subset.Options()
    options.notdef_outline = True
    options.recalc_bounds = True
    options.drop_tables += ["DSIG"]
    font = subset.load_font(source, options)
    available = font.getBestCmap() or {}
    wanted = [cp for cp in codepoints if cp in available]
    missing = [cp for cp in codepoints if cp not in available]

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=wanted)
    subsetter.subset(font)

    tmp = os.path.join(project_dir, "temp", "subset-font.tmp")
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    subset.save_font(font, tmp, options)
    size = os.path.getsize(tmp)

    for target in targets:
        original = os.path.getsize(target)
        if size >= original:
            print(f"subset-font: {target} would not shrink, leaving as is")
            continue
        with open(tmp, "rb") as src, open(target, "wb") as dst:
            dst.write(src.read())
        print(
            f"subset-font: {os.path.basename(target)} {original // 1024} KB -> {size // 1024} KB, "
            f"{len(wanted)} glyphs kept"
        )
    os.remove(tmp)
    if missing:
        # Characters the font never had (emoji, fancy letters in author names).
        print(f"subset-font: {len(missing)} char(s) are not in the font anyway")


if __name__ == "__main__":
    main()
