"""Traces the reference piece picture (the Modern set, supplied by the project owner) into recolourable glyph definitions.
White and black pieces are the same drawing in different colours: the silhouette (with its holes)
comes from the black row, the outline lines from the white row (sharpest contrast), shading and
highlights from the black row — as overlays that work on any colour."""
import json, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
import potrace

# Usage: python3 tools/art/trace-piece-set.py tools/art/modern-reference.png content/builtin/standard/glyphs/modern
# (needs: pip install numpy scipy pillow potracer). The picture: white pieces on the top row, black
# pieces on the bottom row, 150 × 150 px per piece, in the order below.
SRC = sys.argv[1]
OUT = sys.argv[2]
K = 6  # upscaling before thresholding (smooth curves)
im = Image.open(SRC).convert("L")
W, H = im.size
big = np.asarray(im.resize((W * K, H * K), Image.BICUBIC)).astype(float)
ROLES = ["king", "queen", "bishop", "knight", "rook", "pawn"]

def best_shift(a, b):
    """Shift of b (black-row outline) onto a (white-row outline) maximising overlap."""
    best = (0, 0, -1)
    for dy in range(-3 * K, 3 * K + 1, 2):
        for dx in range(-3 * K, 3 * K + 1, 2):
            s = (a & np.roll(np.roll(b, dy, 0), dx, 1)).sum()
            if s > best[2]:
                best = (dy, dx, s)
    return best[0], best[1]

def path_d(mask):
    bm = potrace.Bitmap(~mask)
    plist = bm.trace(turdsize=int(1.5 * K * K), alphamax=1.0, opticurve=True, opttolerance=0.2)
    f = lambda p: f"{p.x / K:.1f} {p.y / K:.1f}"
    out = []
    for c in plist:
        d = [f"M{f(c.start_point)}"]
        for s in c:
            d.append(f"L{f(s.c)}L{f(s.end_point)}" if s.is_corner else f"C{f(s.c1)} {f(s.c2)} {f(s.end_point)}")
        out.append("".join(d) + "Z")
    return "".join(out)

def tidy(m, r):
    """Removes thin bands (anti-aliasing along lines) and specks: regions thinner than ~r px."""
    st = ndi.generate_binary_structure(2, 1)
    return ndi.binary_dilation(ndi.binary_erosion(m, st, iterations=r), st, iterations=r) & m

paths = {}
for i, role in enumerate(ROLES):
    x0, x1 = i * 150 * K, (i + 1) * 150 * K
    top = big[0:150 * K, x0:x1]
    bot = big[150 * K:300 * K, x0:x1]
    out_w = top < 158                      # white row: outline (#454644) on #f8f9f8
    out_b = bot < 62                       # black row: outline (#302f2d) on #555352
    dy, dx = best_shift(out_w, out_b)
    bot = np.roll(np.roll(bot, dy, 0), dx, 1)
    # Silhouette: everything inside the outer outline, minus the openings (king's eyes): regions
    # enclosed by outline lines that are background-white in the black row.
    filled = ndi.binary_fill_holes((bot < 170) | out_w)
    lab, n = ndi.label(filled & ~out_w)
    holes = np.zeros_like(filled)
    for j in range(1, n + 1):
        reg = lab == j
        if bot[reg].mean() > 170:
            holes |= reg
    sil = filled & ~holes
    body_inner = sil & ~ndi.binary_dilation(out_w, iterations=K)
    shade = tidy(body_inner & (bot > 56) & (bot < 77), 2 * K // 3)
    light = tidy(body_inner & (bot > 98) & (bot < 140), K // 2)
    paths[role] = {"sil": path_d(sil), "out": path_d(out_w), "shade": path_d(shade), "light": path_d(light), "shift": (dy / K, dx / K)}
    ys, xs = np.nonzero(sil)
    paths[role]["box"] = (xs.min() / K, xs.max() / K, ys.min() / K, ys.max() / K)
    print(role, "shift", dy / K, dx / K, "box", paths[role]["box"], {k: len(v) for k, v in paths[role].items() if isinstance(v, str)})

# One scale for every piece (relative sizes as in the picture), one baseline, centred.
bottom = max(p["box"][3] for p in paths.values())
top_ = min(p["box"][2] for p in paths.values())
S = (bottom - top_) / 0.85                 # the tallest piece fills 85 % of the square
os.makedirs(OUT, exist_ok=True)
NAMES = {r: r.capitalize() for r in ROLES}
PALETTE = {"white": {"fill": "#f8f9f8", "outline": "#454644", "detail": "#454644"},
           "black": {"fill": "#555352", "outline": "#302f2d", "detail": "#302f2d"},
           "outline": "#333231"}
for role, p in paths.items():
    cx = (p["box"][0] + p["box"][1]) / 2
    vx, vy = cx - S / 2, bottom + 0.06 * S - S
    markup = (
        f'<path d="{p["sil"]}" fill="{{B}}" fill-rule="evenodd"/>'
        + (f'<path d="{p["shade"]}" fill="#000" fill-opacity=".17" fill-rule="evenodd"/>' if p["shade"] else "")
        + (f'<path d="{p["light"]}" fill="#fff" fill-opacity=".19" fill-rule="evenodd"/>' if p["light"] else "")
        + f'<path d="{p["out"]}" fill="{{L}}" fill-rule="evenodd"/>'
    )
    d = {
        "schemaVersion": 1,
        "id": f"standard:glyph/modern/{role}",
        "name": f"{NAMES[role]} shape (Modern set)",
        "description": f"The {role} of the built-in Modern piece set (the default look), traced from the reference picture: the same drawing for every colour, recoloured per player (body, outline; shading and highlights are overlays). Choose the piece set in Settings → Board; use it for your own pieces through appearance.glyph, or copy it as a starting point.",
        "tags": ["builtin-art", "piece-set:modern", f"glyph:{role}"],
        "viewBox": f"{vx:.2f} {vy:.2f} {S:.2f} {S:.2f}",
        "light": markup,
        "dark": markup,
        "palette": PALETTE,
    }
    with open(f"{OUT}/{role}.json", "w") as fh:
        json.dump(d, fh, indent=2)
        fh.write("\n")
print("S", S)
