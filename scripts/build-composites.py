#!/usr/bin/env python3
"""
Assemble word glyphs out of shared components.

index.ts emits a font holding only components — one glyph per ASCII character
and one per distinct hanzi — plus a plan saying where each word's characters
sit. This script turns that plan into TrueType composite glyphs: a word glyph
is a list of references to component glyphs with x/y offsets, not its own copy
of their outlines.

That distinction is the whole reason a 25k-word vocabulary is shippable. Drawn
as independent outlines, every word carries a full set of letter and hanzi
contours, and words that share a root pay for it repeatedly — "science",
"scientist", "scientists" and "scientific" each redraw the same shapes. As
components, the marginal cost of a word is a handful of ~8-byte component
records, and the outlines exist once.

The composites land at the PUA codepoints the plan assigns, which is what
scripts/inject-gloss-gsub.py then wires up with GSUB rules.

Usage:
    python3 scripts/build-composites.py <font.ttf> <composite-plan.json> [output.ttf]

If output.ttf is omitted the input font is overwritten.

Requires: pip3 install fonttools
"""

import json
import sys

try:
    from fontTools.ttLib import TTFont
    from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent
except ImportError:
    print(
        "Error: fonttools not installed. Run: pip3 install fonttools",
        file=sys.stderr,
    )
    sys.exit(1)


def composite_name(codepoint: int) -> str:
    return f"w{codepoint:X}"


def add_to_cmap(font: TTFont, additions: dict) -> None:
    """Maps codepoints to glyph names in each cmap subtable that can hold
    them. svg2ttf emits three kinds and they do not have the same reach:
    format 0 is single-byte (Mac), format 4 is BMP-only, and only format 12
    addresses the supplementary planes the larger vocabularies spill into."""
    for subtable in font["cmap"].tables:
        if subtable.format == 0:
            ceiling = 0x100
        elif subtable.format == 4:
            ceiling = 0x10000
        elif subtable.format == 12:
            ceiling = 0x110000
        else:
            continue
        for codepoint, name in additions.items():
            if codepoint < ceiling:
                subtable.cmap[codepoint] = name


def drop_from_cmap(font: TTFont, low: int, high: int) -> int:
    """Unmaps the component scaffolding; the glyphs stay, reachable only
    through the composites that reference them."""
    dropped = 0
    for subtable in font["cmap"].tables:
        for codepoint in [c for c in subtable.cmap if low <= c <= high]:
            del subtable.cmap[codepoint]
            dropped += 1
    return dropped


def main() -> None:
    if len(sys.argv) < 3:
        print(
            f"Usage: {sys.argv[0]} <font.ttf> <composite-plan.json> [output.ttf]",
            file=sys.stderr,
        )
        sys.exit(1)

    font_path = sys.argv[1]
    plan_path = sys.argv[2]
    output_path = sys.argv[3] if len(sys.argv) > 3 else font_path

    with open(plan_path, encoding="utf-8") as f:
        plan = json.load(f)

    font = TTFont(font_path)
    glyf = font["glyf"]
    hmtx = font["hmtx"]
    cmap = font.getBestCmap()

    missing = set()
    names = []
    glyphs = {}
    metrics = {}

    for codepoint, advance, parts in plan["composites"]:
        glyph = Glyph()
        glyph.numberOfContours = -1  # marks it composite
        glyph.components = []
        for component_cp, dx, dy in parts:
            component_name = cmap.get(component_cp)
            if component_name is None:
                missing.add(component_cp)
                continue
            component = GlyphComponent()
            component.glyphName = component_name
            component.x = dx
            component.y = dy
            # fontTools fills in ARGS_ARE_XY_VALUES and the chaining bits when
            # it compiles; ROUND_XY_TO_GRID keeps offsets on integer pixels.
            component.flags = 0x4
            glyph.components.append(component)

        if not glyph.components:
            continue
        name = composite_name(codepoint)
        names.append(name)
        glyphs[name] = glyph
        metrics[name] = advance

    if missing:
        sample = ", ".join(f"U+{cp:04X}" for cp in sorted(missing)[:8])
        print(
            f"Error: {len(missing)} component(s) not in the font ({sample})",
            file=sys.stderr,
        )
        sys.exit(1)

    # Register the new glyphs, then resolve their bounds — recalcBounds walks
    # the components, so they have to be reachable through glyf first.
    font.setGlyphOrder(font.getGlyphOrder() + names)
    glyf.glyphs.update(glyphs)
    glyf.glyphOrder = font.getGlyphOrder()
    for name in names:
        glyph = glyf[name]
        glyph.recalcBounds(glyf)
        hmtx.metrics[name] = (metrics[name], glyph.xMin)

    add_to_cmap(font, {cp: composite_name(cp) for cp, _, _ in plan["composites"]})
    low, high = plan["componentRange"]
    unmapped = drop_from_cmap(font, low, high)

    # Glyph names cost real bytes at this glyph count and nothing reads them
    # at render time; format 3.0 drops the table's name array entirely.
    font["post"].formatType = 3.0
    font["post"].extraNames = []
    font["post"].mapping = {}
    font["post"].glyphOrder = None

    font["maxp"].recalc(font)
    font.save(output_path)

    components = len(font.getGlyphOrder()) - len(names)
    print(
        f"wrote: {output_path} ({len(names)} composite glyphs over "
        f"{components} components, {unmapped} component codepoints unmapped)"
    )


if __name__ == "__main__":
    main()
