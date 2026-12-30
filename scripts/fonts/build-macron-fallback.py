"""Build the macron supplement for Aspekta.

Aspekta has no macron, so the brand name TŌPTĒCH fell back to next/font's
Arial-based fallback for Ō and Ē. This writes a tiny OFL font per weight that
holds only the precomposed macron vowels (Āā Ēē Īī Ōō Ūū), drawn from
Aspekta's own letters plus a bar sized from the E stroke. It goes FIRST in the
font stack (src/lib/fonts.ts): after Aspekta, its Arial fallback would win.
The Reserved Font Name forbids calling it Aspekta.

Re-running it is a no-op for unchanged glyphs: timestamps come from Aspekta.

    python -m venv /tmp/ft && /tmp/ft/bin/pip install fonttools brotli
    /tmp/ft/bin/python scripts/fonts/build-macron-fallback.py
"""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.recordingPen import RecordingPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.ttLib import TTFont

FONT_DIR = Path(__file__).resolve().parents[2] / 'src/app/fonts/aspekta'
FAMILY = 'TopTech Macrons'
WEIGHTS = ('400', '700', '800')
# glyph name: (base glyph, code point). ī sits on the dotless i.
GLYPHS = {
    'Amacron': ('A', 0x0100),
    'amacron': ('a', 0x0101),
    'Emacron': ('E', 0x0112),
    'emacron': ('e', 0x0113),
    'Imacron': ('I', 0x012A),
    'imacron': ('dotlessi', 0x012B),
    'Omacron': ('O', 0x014C),
    'omacron': ('o', 0x014D),
    'Umacron': ('U', 0x016A),
    'umacron': ('u', 0x016B),
}
# Unicode range for src/lib/fonts.ts; keep the two in sync.
UNICODE_RANGE = ', '.join(f'U+{code:04X}' for _, code in GLYPHS.values())

# Aspekta's accent placement: capital accents start 48 units above the letter's
# top (Eacute at 768, Oacute at 780 over the O overshoot); lowercase accents
# start at acutecomb's own bottom, 586.
CAP_ACCENT_GAP = 48
LOWER_ACCENT_BOTTOM = 586
# Fraction of the E stem used for the bar, and of the E/e ink width for its length.
THICKNESS_RATIO = 0.7
WIDTH_RATIO = 0.62
# Minimum side room (units, both sides together) left beside the bar on narrow letters.
NARROW_MARGIN = 40
# Hinting zones and stems copied from Aspekta, so the new glyphs snap like their neighbours.
PRIVATE_KEYS = ('BlueValues', 'OtherBlues', 'BlueScale', 'BlueShift', 'BlueFuzz', 'StdHW', 'StdVW', 'StemSnapH', 'StemSnapV')


def bounds(glyph_set, name):
    pen = BoundsPen(glyph_set)
    glyph_set[name].draw(pen)
    return pen.bounds


def e_stem(glyph_set):
    """Thickness of the E's top bar: cap height minus the next contour y below it."""
    recording = RecordingPen()
    glyph_set['E'].draw(recording)
    ys = sorted({point[1] for _, args in recording.value for point in args})
    stem = ys[-1] - ys[-2]
    # Aspekta's E bars run 80-162 units; outside that the outline changed shape.
    assert 50 <= stem <= 200, f'unexpected E top bar thickness {stem}; measure it by hand'
    return stem


def ink_width(glyph_set, name):
    left, _, right, _ = bounds(glyph_set, name)
    return right - left


def build(weight):
    source = TTFont(FONT_DIR / f'Aspekta-{weight}.woff2')
    glyph_set = source.getGlyphSet()
    stem = e_stem(glyph_set)
    thickness = round(stem * THICKNESS_RATIO)
    bar_widths = {
        'upper': round(ink_width(glyph_set, 'E') * WIDTH_RATIO),
        'lower': round(ink_width(glyph_set, 'e') * WIDTH_RATIO),
    }

    charstrings = {'.notdef': T2CharStringPen(500, None).getCharString()}
    metrics = {'.notdef': (500, 0)}
    for name, (base, _) in GLYPHS.items():
        left, _, right, top = bounds(glyph_set, base)
        is_upper = name[0].isupper()
        width = glyph_set[base].width
        # Narrow I/ı: keep the bar inside the advance so it never touches a neighbour.
        bar_width = min(bar_widths['upper' if is_upper else 'lower'], width - NARROW_MARGIN)
        center = (left + right) / 2
        pen = T2CharStringPen(width, None)
        glyph_set[base].draw(pen)
        x0, x1 = round(center - bar_width / 2), round(center + bar_width / 2)
        y0 = top + CAP_ACCENT_GAP if is_upper else LOWER_ACCENT_BOTTOM
        y1 = y0 + thickness
        pen.moveTo((x0, y0))
        pen.lineTo((x1, y0))
        pen.lineTo((x1, y1))
        pen.lineTo((x0, y1))
        pen.closePath()
        charstrings[name] = pen.getCharString()
        metrics[name] = (width, min(left, x0))

    source_private = source['CFF '].cff.topDictIndex[0].Private
    private = {key: getattr(source_private, key) for key in PRIVATE_KEYS if hasattr(source_private, key)}

    builder = FontBuilder(source['head'].unitsPerEm, isTTF=False)
    builder.setupGlyphOrder(list(charstrings))
    builder.setupCharacterMap({code: name for name, (_, code) in GLYPHS.items()})
    style = {'400': 'Regular', '700': 'Bold', '800': 'ExtraBold'}[weight]
    builder.setupCFF(f'TopTechMacrons-{style}', {'FullName': f'{FAMILY} {style}'}, charstrings, private)
    builder.setupHorizontalMetrics(metrics)
    # Same vertical metrics as Aspekta, so the fallback never grows a line box.
    hhea, os2 = source['hhea'], source['OS/2']
    builder.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
    builder.setupNameTable(
        {
            'familyName': FAMILY,
            'styleName': style,
            # OFL condition 2: keep the original copyright notice.
            'copyright': f"{source['name'].getDebugName(0).rstrip('.')}. Modified by TOPTECH: macron vowels added.",
            'fullName': f'{FAMILY} {style}',
            'psName': f'TopTechMacrons-{style}',
            'licenseDescription': 'SIL Open Font License 1.1',
            'licenseInfoURL': 'https://openfontlicense.org',
        }
    )
    builder.setupOS2(
        usWeightClass=int(weight),
        sTypoAscender=os2.sTypoAscender,
        sTypoDescender=os2.sTypoDescender,
        sTypoLineGap=os2.sTypoLineGap,
        usWinAscent=os2.usWinAscent,
        usWinDescent=os2.usWinDescent,
        sCapHeight=os2.sCapHeight,
        sxHeight=os2.sxHeight,
        version=4,
        fsSelection=os2.fsSelection,
    )
    head = builder.font['head']
    head.macStyle = source['head'].macStyle
    head.created, head.modified = source['head'].created, source['head'].modified
    builder.setupPost()
    builder.font.flavor = 'woff2'
    builder.font.recalcTimestamp = False
    out = FONT_DIR / f'TopTechMacrons-{weight}.woff2'
    builder.save(out)
    print(f'{out.name}: stem {stem}, bars {bar_widths} x {thickness}')


for weight in WEIGHTS:
    build(weight)
print(f'unicode-range: {UNICODE_RANGE}')
