"""Takes the league, team, sponsor and kit-maker marks off the create page's stills and the robot king.

    python scripts/media/league-intros/clean_stills.py football --from <dir>              (from the repo root)
    python scripts/media/league-intros/clean_stills.py football --from <dir> --to <dir>   write there, to look at first

Every mark is traced by hand, in the still's own pixels, and painted over with what is beside it. Nothing
outside a traced outline changes. --from holds the stills as they were before this: they are in git, at ba82ba59.
Needs numpy and Pillow. The stills are JPEGs named .png, as they always were.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, JpegImagePlugin

from cut_robots import ROBOTS, carry, filled, spread

HERE = Path(__file__).resolve().parent
PUBLIC = HERE.parents[2] / "public"
FONT = PUBLIC / "fonts/landing/archivo-latin-700-normal.woff2"
SPORT, CONCEPT = "media/create-league/sports/thumbnail/", "media/create-league/concept/thumbnails/"
W, H = 832, 1248
GRAIN = np.random.default_rng(7).normal(0, 0.006, (H, W))[..., None]

# What a fill may take its colour from. Without one, a stripe beside the mark would bleed into it.
CLOTH = {
    None: lambda r, g, b: np.ones_like(r, bool),
    "blue": lambda r, g, b: r - b < -0.12,
    "gold": lambda r, g, b: r - b > 0.2,
    "warm": lambda r, g, b: r - b > 0.06,
    "dark": lambda r, g, b: r + g + b < 1.15,
    "pale": lambda r, g, b: (np.maximum(np.maximum(r, g), b) - np.minimum(np.minimum(r, g), b) < 0.12) & (r + g + b > 0.9),
    "black": lambda r, g, b: (r + g + b < 0.5) & (abs(r - b) < 0.08),
    "yellow": lambda r, g, b: (r > 0.75) & (r - b > 0.3),
    "violet": lambda r, g, b: (b - g > 0.1) & (r < 0.45),
    "white": lambda r, g, b: r + g + b > 2.1,
    "green": lambda r, g, b: (g - r > 0.07) & (g - b > 0.03),
    "red": lambda r, g, b: (r - b > 0.25) & (r - g > 0.25),
}


def line(points, x):
    return np.interp(x, [p[0] for p in points], [p[1] for p in points])


def blurred(mask, radius):
    r = int(radius * 3) + 1
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / radius) ** 2)
    for axis in (0, 1):
        padded = np.pad(np.asarray(mask, float), [(r, r) if a == axis else (0, 0) for a in (0, 1)], mode="edge")
        mask = sum(w * np.take(padded, np.arange(i, i + mask.shape[axis]), axis) for i, w in enumerate(k / k.sum()))
    return mask


def sample(of, x, y):
    """The colour of a picture between its pixels."""
    x, y = np.clip(x, 0, of.shape[1] - 1.001), np.clip(y, 0, of.shape[0] - 1.001)
    i, j = x.astype(int), y.astype(int)
    p, q = (x - i)[..., None], (y - j)[..., None]
    return (of[j, i] * (1 - p) + of[j, i + 1] * p) * (1 - q) + (of[j + 1, i] * (1 - p) + of[j + 1, i + 1] * p) * q


class Still:
    def __init__(self, path):
        global W, H, GRAIN
        file = Image.open(path)
        if file.size != (W, H):
            W, H = file.size
            GRAIN = np.random.default_rng(7).normal(0, 0.006, (H, W))[..., None]
        self.tables, self.sampling = file.quantization, JpegImagePlugin.get_sampling(file)
        self.img = np.asarray(file.convert("RGB"), float) / 255
        self.first = self.img.copy()

    def mask(self, outlines, at=0.3):
        out = np.zeros((H, W), bool)
        for o in outlines:  # each in its own corner of the picture: a mask of all of it is slow to make
            x, y = (max(int(min(p[a] for p in o)) - 2, 0) for a in (0, 1))
            size = (min(int(max(p[0] for p in o)) + 3, W) - x, min(int(max(p[1] for p in o)) + 3, H) - y)
            out[y : y + size[1], x : x + size[0]] |= filled(size, [[(a - x, b - y) for a, b in o]]) > at
        return out

    def put(self, todo, new, soft=0.7, cover=None):
        """Lays new over todo, its edge a little soft, with the grain the picture has. cover: how much of each pixel."""
        ys, xs = np.where(todo)
        near = (slice(max(ys.min() - 16, 0), ys.max() + 17), slice(max(xs.min() - 16, 0), xs.max() + 17))
        edge = np.clip(blurred(todo[near], soft) * 2, 0, 1)[..., None]
        if cover is not None:
            edge = edge * cover[near][..., None]
        self.img[near] = np.clip(self.img[near] * (1 - edge) + (new + GRAIN)[near] * edge, 0, 1)

    def fill(self, *marks, cloth=None, within=None, avoid=(), keep=(), only=None, spare=None):
        """
        Fills each mark smoothly from the cloth round it. within: the board a mark is on, so that no colour comes from
        past its frame. avoid: outlines no colour may come from. keep: outlines in front, not painted. only: a mask to
        stay inside, 0 to 1. spare: leaves alone what is brighter than this, which is lightning in front of a banner.
        """
        todo = self.mask(marks, 0.02) & ~self.mask(keep, 0.5)
        if only is not None:
            todo &= only > 0.02
        if spare:
            todo &= self.img.max(2) < spare
        known = ~self.mask([*marks, *avoid, *keep], 0.02) & CLOTH[cloth](*np.moveaxis(self.img, 2, 0))
        if within:
            known &= self.mask([within], 0.98)
        new = spread(self.img, known, todo, 700)
        assert new[todo].max(1).min() > 0, f"nothing beside this mark to fill it from: {marks[0]}"
        self.put(self.mask(marks) & todo, new, cover=only)

    def wash(self, outline, *spots):
        """Paints an outline from the picture's own colour at one spot to its colour at another, along the line between them."""
        (ax, ay), (bx, by) = spots
        a, b = (self.first[y - 1 : y + 2, x - 1 : x + 2].mean((0, 1)) for x, y in spots)
        gy, gx = np.mgrid[0:H, 0:W]
        k = np.clip(((gx - ax) * (bx - ax) + (gy - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1)[..., None]
        self.put(self.mask([outline]), a * (1 - k) + b * k)

    def kit(self, robot):
        """The marks the films' robot is already cut without: see cut_robots.py."""
        r, spots = ROBOTS[robot], [o for o, _ in ROBOTS[robot]["marks"]]
        body = (filled((W, H), r["body"], r.get("ball")) * (1 - filled((W, H), r["holes"])))
        for outline, cloth in r["marks"]:
            self.fill(outline, cloth=cloth, avoid=[o for o in spots if o is not outline], only=body)
        for outline, sides, edge in r.get("bands", ()):
            self.put(self.mask([outline], 0.5), carry(self.img, self.mask([outline], 0.5), *sides, line(edge, np.arange(W))))

    def dull(self, outline):
        """Turns green lettering back into the black it is printed on."""
        r, g, b = np.moveaxis(self.img, 2, 0)
        low = np.minimum(r, b)
        self.put(self.mask([outline]) & (g - np.maximum(r, b) > 0.04), np.dstack([low, low, low * 1.05]), 0.5)

    def stripes(self, outline, left, upper, lower, shade=0.0):
        """Runs a striped band on over a mark, mirrored in from its left, between two of its edges. shade darkens it as it goes."""
        rows, new = np.arange(H), self.img.copy()
        for x in range(left, int(max(p[0] for p in outline)) + 3):
            m = 2 * left - x
            y = line(upper, m) + (rows - line(upper, x)) * (line(lower, m) - line(upper, m)) / (line(lower, x) - line(upper, x))
            new[:, x] = sample(self.img, np.full(H, m), y) * (1 - shade * (x - left))
        self.put(self.mask([outline]), new)

    def wipe(self, top, bottom, clean, keep=()):
        """Blanks a sign between two edges. Each row of it runs from one clean stretch of the sign, (x, x), to the next."""
        x0, x1 = round(top[0][0]), round(top[-1][0])
        xs, steps = np.arange(x0, x1 + 1), np.linspace(0, 1, 48)
        t, b = line(top, xs), line(bottom, xs)
        ends = [((a + z) / 2, np.mean([sample(self.img, np.full(48, x), line(top, x) + steps * (line(bottom, x) - line(top, x))) for x in range(a, z + 1)], 0)) for a, z in clean]
        cols = np.stack([[np.interp(xs, [c for c, _ in ends], [p[i, k] for _, p in ends]) for k in range(3)] for i in range(48)])  # row, colour, x
        v = (np.arange(H)[:, None] - t) / (b - t)
        i = np.clip(v, 0, 1) * 47
        low, col, part = np.minimum(i.astype(int), 46), np.broadcast_to(np.arange(len(xs)), v.shape), i - np.minimum(i.astype(int), 46)
        new, todo = self.img.copy(), np.zeros((H, W), bool)
        for k in range(3):
            new[:, x0 : x1 + 1, k] = cols[low, k, col] * (1 - part) + cols[low + 1, k, col] * part
        todo[:, x0 : x1 + 1] = (v >= 0) & (v <= 1)
        self.put(todo & ~self.mask(keep, 0.5), new)

    def sign(self, words, top, bottom, color, blur=0.6, alpha=0.95, keep=()):
        """Letters on a sign, standing between two edges that may curve, as wide as the edges are long."""
        face = ImageFont.truetype(str(FONT), 160)
        l, t, r, b = face.getbbox(words)
        flat = Image.new("L", (r - l, b - t))
        ImageDraw.Draw(flat).text((-l, -t), words, font=face, fill=255)
        self.stamp(np.asarray(flat, float)[..., None] / 255, None, top, bottom, blur, alpha, keep, np.array(color) / 255)

    def crest(self, x, y, width, blur=0.5, alpha=1.0, light=1.0, keep=(), lean=0.0):
        """The AllFantasy crest, its middle at (x, y). lean drops its right side by so much of its width."""
        art = Image.open(PUBLIC / "af-crest-transparent.png").convert("RGBA")
        art = art.crop(art.getchannel("A").getbbox()).resize((400, 460), Image.LANCZOS)
        a, tall, d, half = np.asarray(art, float) / 255, width * 1.15, lean * width / 2, width / 2
        self.stamp(a[..., 3:], a[..., :3] * light, [(x - half, y - tall / 2 - d), (x + half, y - tall / 2 + d)], [(x - half, y + tall / 2 - d), (x + half, y + tall / 2 + d)], blur, alpha, keep)

    def laces(self, a, b, stitches, tall, color=(0.93, 0.91, 0.89)):
        """A football's laces: a seam from a to b with stitches across it."""
        a, b = np.array(a, float), np.array(b, float)
        along = (b - a) / np.hypot(*(b - a))
        over = np.array([-along[1], along[0]])
        bar = lambda p, q, half, side: [tuple(p - side * half), tuple(q - side * half), tuple(q + side * half), tuple(p + side * half)]  # noqa: E731
        spots = [a + (b - a) * (i + 0.5) / stitches for i in range(stitches)]
        marks = [bar(a, b, 0.9, over), *[bar(m - over * tall / 2, m + over * tall / 2, 1.1, along) for m in spots]]
        self.put(self.mask(marks, 0.5), np.ones((H, W, 1)) * np.array(color), 0.5)

    def stamp(self, cover, paint, top, bottom, blur, alpha, keep, color=None):
        n, x0, x1 = 3, top[0][0], top[-1][0]  # drawn at three times the size, and shrunk
        a, z = max(int(x0) - 3, 0), min(int(x1) + 4, W)
        c, d = max(int(min(p[1] for p in top)) - 3, 0), min(int(max(p[1] for p in bottom)) + 4, H)
        gx, gy = np.meshgrid(a + (np.arange((z - a) * n) + 0.5) / n - 0.5, c + (np.arange((d - c) * n) + 0.5) / n - 0.5)
        t, b = line(top, gx), line(bottom, gx)
        u, v = (gx - x0) / (x1 - x0), (gy - t) / (b - t)
        on = ((u >= 0) & (u <= 1) & (v >= 0) & (v <= 1))[..., None]

        def shrink(m):
            m = m.reshape(d - c, n, z - a, n, -1).mean((1, 3))
            return np.dstack([blurred(m[..., k], blur) for k in range(m.shape[2])]) if blur else m

        k = sample(cover, u * (cover.shape[1] - 1), v * (cover.shape[0] - 1)) * on
        mix = shrink(k)
        rgb = color if paint is None else shrink(sample(paint, u * (paint.shape[1] - 1), v * (paint.shape[0] - 1)) * k) / np.maximum(mix, 1e-4)
        mix = mix * alpha * ~self.mask(keep, 0.5)[c:d, a:z, None]
        self.img[c:d, a:z] = np.clip(self.img[c:d, a:z] * (1 - mix) + (rgb + GRAIN[c:d, a:z]) * mix, 0, 1)

    def rub(self, outline, like, keep=(), avoid=()):
        """
        Rubs a reflection off a floor. Its rows, and any line painted across them, come from between two clean columns,
        like; how light they are comes from the floor all round it, so that no edge shows.
        """
        todo = self.mask([outline]) & ~self.mask(keep, 0.5)
        clean = self.img[:, like[0] : like[1]].mean(1, keepdims=True)
        known = ~self.mask([outline, *keep, *avoid], 0.02)
        self.put(todo, clean + spread(self.img - clean, known, todo, 900), 1.2, cover=1.0 - self.mask(keep, 0.5))

    def save(self, *paths):
        out = Image.fromarray((self.img * 255 + 0.5).astype(np.uint8))
        for p in paths:
            p.parent.mkdir(parents=True, exist_ok=True)
            out.save(p, "JPEG", qtables=self.tables, subsampling=self.sampling)
        print(f"{paths[0].name}: {(np.abs(self.img - self.first).max(2) > 0.004).mean():.1%} of the picture painted")


def inset(top, bottom, x0, x1, a, b):
    """Where letters stand on a curved ribbon: from a to b of the way down it, between x0 and x1."""
    xs = np.linspace(x0, x1, 24)
    t, u = line(top, xs), line(bottom, xs)
    return list(zip(xs, t + (u - t) * a)), list(zip(xs, t + (u - t) * b))


def level(x0, x1, y0, y1):
    return [(x0, y0), (x1, y0)], [(x0, y1), (x1, y1)]


WHITE, NAVY = (236, 240, 250), (28, 48, 112)


def football(s):
    # The kit: a league shield at the neck, on the sleeve, the helmet and the trousers, and the maker's tick four times.
    s.fill([(385, 477), (397, 473), (408, 477), (408, 488), (396, 496), (387, 491)], cloth="gold")
    s.fill([(544, 437), (549, 436), (553, 443), (557, 440), (560, 441), (559, 446), (556, 452), (549, 452), (544, 446)], cloth="dark")
    s.stripes([(545, 456), (559, 452), (562, 453), (568, 458), (573, 466), (577, 478), (581, 490), (576, 495), (563, 490), (545, 496)], 545,
              [(506, 496), (518, 486), (524, 481), (530, 477), (540, 472), (550, 469), (556, 467.5), (563, 466.3), (570, 466), (584, 467)],
              [(506, 518), (518, 510), (524, 506), (530, 501.5), (540, 494), (550, 489), (556, 487.3), (563, 486.3), (570, 486), (584, 488)], shade=0.007)
    s.fill([(549, 453), (559, 449), (562, 453), (568, 458), (566, 460), (553, 459)], cloth="dark")
    s.wash([(455, 306), (463, 303), (469, 312), (475, 325), (478, 337), (470, 336), (463, 322)], (449, 309), (463, 334))
    s.fill([(336, 717), (349, 718), (348, 733), (341, 739), (334, 736), (335, 726)], cloth="pale")
    s.fill([(445, 718), (451, 718), (453, 724), (478, 713), (480, 717), (457, 733), (448, 736), (443, 728)], cloth="pale")
    s.fill([(307, 1108), (313, 1106), (319, 1118), (346, 1101), (348, 1104), (317, 1129), (311, 1129), (306, 1119)])
    s.fill([(563, 1147), (568, 1147), (580, 1155), (581, 1160), (574, 1158)])
    s.fill([(536, 1091), (547, 1089), (552, 1097), (550, 1106), (541, 1107), (536, 1100)], cloth="pale")
    # The stadium screen: ours, without the shield under it.
    s.fill([(555, 401), (596, 398), (597, 422), (578, 431), (556, 425)], cloth="blue", avoid=[[(520, 385), (630, 368), (630, 400), (520, 412)]])
    s.crest(576, 416, 24, blur=0.9, alpha=0.9)
    # The emblem over the word on that screen.
    s.fill([(564, 380), (569, 373), (573, 367), (579, 368.5), (586, 374.5), (588, 379)], cloth="blue", within=[(526, 362), (627, 358), (627, 374), (588, 379), (564, 380.5), (526, 384)])


def hockey(s):
    s.kit("hockey")
    s.fill([(362, 1082), (384, 1070), (386, 1074), (364, 1087)], cloth="dark")
    s.fill([(41, 1127), (60, 1119), (76, 1121), (95, 1113), (116, 1113), (114, 1122), (95, 1127), (70, 1133), (44, 1134)], avoid=[[(114, 1080), (140, 1080), (140, 1150), (114, 1150)]])
    s.dull([(262, 838), (299, 812), (286, 850), (180, 1034), (166, 1034)])
    # Three banners in the roof.
    s.fill([(240, 53), (262, 52), (270, 58), (268, 90), (255, 103), (240, 99), (239, 85), (242, 74)], [(238, 105), (273, 104), (273, 131), (238, 137)])
    s.fill([(376, 100), (376, 62), (390, 53), (408, 52), (427, 53), (441, 62), (441, 100)], cloth="blue")
    s.fill([(376, 100), (441, 100), (430, 111), (408, 118), (386, 111)], cloth="warm")
    s.crest(408, 86, 62, blur=0.8, light=0.62)
    s.fill([(557, 58), (571, 55), (596, 55), (607, 62), (607, 96), (584, 109), (557, 96)], [(543, 108), (621, 107), (621, 124), (608, 135), (558, 135), (543, 124)], spare=0.62)
    s.crest(582, 84, 44, blur=0.9, light=0.6, alpha=0.95)
    s.sign("ALLFANTASY", *level(551, 613, 114, 122), (34, 46, 84), blur=0.8, alpha=0.85)
    # The ribbon round the stands.
    top = [(0, 443), (40, 454), (80, 463), (120, 470), (160, 476), (200, 480), (240, 483), (280, 485), (300, 485.5)]
    low = [(0, 467), (40, 477), (80, 484), (120, 491), (160, 496), (200, 500), (240, 502), (280, 503.5), (300, 504)]
    s.wipe(*inset(top, low, 31, 260, 0.05, 0.94), clean=[(21, 29), (262, 284)])
    s.sign("ALLFANTASY HOCKEY", *inset(top, low, 40, 222, 0.2, 0.8), WHITE, blur=0.8)
    s.fill([(314, 488), (331, 488), (326.3, 501), (315, 501)], cloth="gold", within=[(296, 485), (332, 485), (325.5, 503), (296, 503)])
    s.fill([(331, 487.5), (333.5, 487.5), (328.8, 501.5), (326.3, 501.5)], cloth="blue", within=[(332, 485), (337, 485), (330, 504), (325.5, 504)])
    # The boards, and what of them the ice gives back.
    stick = [(305, 775), (321, 780), (297, 811), (289, 822), (284, 835), (279, 848), (265, 880), (250, 910), (240, 932), (218, 932), (230, 910), (246, 880), (262, 848), (282, 812), (292, 795)]
    left, mid, right = [(0, 806), (137, 802), (136, 855), (0, 883)], [(145, 803), (330, 803), (330, 848), (145, 853)], [(545, 803), (690, 802), (690, 850), (538, 848)]
    s.fill([(0, 816), (49, 804), (50, 854), (0, 868)], [(66, 807), (86, 806), (133, 812), (133, 846), (86, 858), (68, 858)], within=left)
    s.fill([(156, 802), (194, 802), (198, 815), (300, 811), (301, 838), (240, 843), (182, 851.5), (158, 851.5)], within=mid, keep=[stick])
    s.fill([(538, 807), (675, 807), (677, 843), (538, 843)], within=right)
    s.fill([(702, 806), (768, 809), (832, 814), (832, 870), (768, 864), (702, 850)], within=[(696, 803), (832, 808), (832, 882), (770, 868), (696, 854)])
    s.sign("ALLFANTASY", [(20, 824), (122, 818)], [(20, 853), (122, 838)], NAVY, blur=0.8, alpha=0.9)
    s.sign("ALLFANTASY", *level(160, 256, 819, 836), NAVY, blur=0.7, alpha=0.9)
    s.sign("ALLFANTASY.AI", *level(554, 674, 816, 834), NAVY, blur=0.6, alpha=0.92)
    s.sign("ALLFANTASY", [(710, 818), (822, 828)], [(710, 838), (822, 858)], NAVY, blur=0.8, alpha=0.9)
    man = [(322, 860), (536, 860), (536, 940), (322, 940)]
    s.rub([(152, 884), (308, 884), (308, 924), (152, 924)], (309, 320), keep=[stick, man])
    s.rub([(536, 884), (677, 884), (677, 924), (536, 924)], (678, 688), keep=[man])
    s.rub([(62, 910), (132, 900), (132, 950), (62, 960)], (50, 61))
    s.rub([(0, 932), (48, 925), (48, 982), (0, 990)], (50, 61))
    s.rub([(702, 902), (770, 914), (770, 962), (702, 950)], (772, 782))
    s.rub([(784, 924), (832, 934), (832, 992), (784, 982)], (772, 782))


def soccer(s):
    s.kit("soccer")
    # The ribbon round the stands named a league.
    s.fill([(114, 450.5), (165, 455.5), (215, 459), (262, 462), (311, 463.5), (311, 484.5), (262, 483.5), (215, 481), (165, 478), (114, 473.5)],
           within=[(96, 447), (165, 453.5), (215, 457), (262, 460), (326, 462.5), (326, 487), (262, 485.5), (215, 483), (165, 480), (96, 474)])
    s.sign("ALLFANTASY", [(130, 456), (165, 459.5), (215, 463), (262, 465.5), (296, 467)], [(130, 470.5), (165, 474), (215, 477.5), (262, 479.7), (296, 481)], (153, 181, 173), blur=1.0, alpha=0.85)
    s.fill([(499, 892), (517, 892), (518, 896), (501, 898)], cloth="blue")
    # The socks: one stripe where there were three.
    s.fill([(352.5, 943), (365, 944.5), (378, 944.5), (391, 942), (401, 937), (406.5, 932), (409, 948), (401, 953), (385, 957.5), (365, 958), (353, 955.5)], cloth="blue",
           within=[(352, 956), (380, 958), (409, 949), (409, 972), (353, 972)])
    s.fill([(459, 952), (470, 953.5), (488, 949.5), (500, 944), (509, 938), (514.5, 948), (503, 958), (488, 965), (472, 968), (461.5, 966)], cloth="blue",
           within=[(462, 967), (488, 966), (515, 951), (517, 978), (463, 982)])
    # The boards.
    s.fill([(148, 794.5), (168, 794.5), (168, 796.5), (240, 796.5), (246, 801), (262, 808), (300, 809), (300, 828), (168, 828.5), (168, 830), (148, 830)], cloth="violet", within=[(138, 796), (238, 796), (262, 807), (300, 807), (318, 797), (331, 797), (331, 829), (138, 829)])
    s.fill([(511, 806), (520, 802.5), (531, 799), (540, 796.5), (677, 800), (677, 827), (531, 828.5), (513, 828.5)], cloth="violet", within=[(533, 798), (694, 798), (694, 829), (533, 829)])
    s.fill([(0, 806), (29, 806), (29, 834), (0, 838)], [(49, 798.5), (67, 798.5), (101, 803), (101, 829), (67, 835.5), (49, 838)], within=[(0, 799.5), (109, 797.5), (109, 828), (0, 842)])
    s.fill([(717, 800), (753, 806), (753, 827), (717, 827)], [(754, 798), (771, 798), (832, 807), (832, 838), (771, 836), (754, 834)], within=[(713, 798), (832, 800), (832, 843), (713, 830)])
    s.sign("ALLFANTASY", *level(158, 298, 807, 823), WHITE, blur=0.8)
    s.sign("ALLFANTASY", *level(545, 674, 805, 821), WHITE, blur=0.8)
    s.sign("ALLFANTASY", [(12, 812), (99, 808)], [(12, 832), (99, 823)], WHITE, blur=0.9, alpha=0.85)
    s.sign("ALLFANTASY", [(722, 808), (826, 813)], [(722, 824), (826, 834)], WHITE, blur=0.9, alpha=0.85)


def basketball(s):
    s.kit("basketball")
    # The shoes and the socks.
    s.fill([(349, 1115), (352, 1106), (365, 1098), (376, 1090), (381, 1104), (368, 1110)], cloth="black")
    s.fill([(504, 1100), (512, 1096), (526, 1101), (525, 1113), (521, 1129), (510, 1129), (509, 1113)], cloth="yellow")
    s.fill([(353, 1042), (359, 1042), (359, 1053), (354, 1053)], [(480, 1061), (499, 1061), (499, 1079), (480, 1079)], cloth="black")
    s.fill([(359, 1032), (374, 1032), (374, 1038), (359, 1038)], [(479, 1049), (494, 1049), (494, 1057), (479, 1057)], cloth="pale")
    # Three banners in the roof.
    s.fill([(385, 58), (432, 58), (433, 168), (384, 168)], cloth="blue", spare=0.6)
    s.crest(408, 98, 42, blur=0.8, light=0.5)
    s.sign("ALLFANTASY", *level(387, 430, 134, 141), (120, 128, 140), blur=0.7)
    s.fill([(245, 53), (311, 55), (311, 115), (280, 121), (245, 117)], [(513, 51), (585, 51), (586, 117), (550, 122), (513, 117)], cloth="blue", spare=0.55)
    s.crest(279, 86, 36, blur=0.8, light=0.42)
    s.crest(549, 84, 36, blur=0.8, light=0.42)
    # The ribbon round the stands.
    top = [(0, 440), (20, 447), (60, 458), (100, 466), (140, 472), (180, 476.5), (220, 480), (260, 482), (300, 484), (330, 485)]
    low = [(0, 464), (20, 469), (60, 480), (100, 488), (140, 494), (180, 498), (220, 501), (260, 503.5), (300, 505), (330, 506)]
    s.wipe(*inset(top, low, 21, 323, 0.03, 0.93), clean=[(12, 20), (325, 326)])
    s.sign("ALLFANTASY BASKETBALL", *inset(top, low, 28, 250, 0.2, 0.8), WHITE, blur=0.8)
    # The boards, and what of them the floor gives back.
    s.fill([(3, 811), (62, 810), (62, 859), (3, 868)], within=[(0, 811), (65, 809), (65, 861), (0, 873)])
    s.fill([(70, 810), (113, 811), (113, 852), (70, 860)], within=[(68, 809), (114, 808), (114, 853), (68, 861)])
    s.fill([(143, 808), (180, 808), (186, 819), (301, 819), (301, 844), (170, 847), (144, 844)], within=[(137, 807), (306, 807), (306, 850), (137, 850)])
    s.fill([(540, 809), (566, 809), (688, 815), (688, 846), (566, 848), (540, 848)], within=[(536, 807.5), (694, 807.5), (694, 849.5), (536, 849.5)])
    s.fill([(722, 813), (766, 814), (767, 852), (722, 849)], within=[(720, 810), (769, 811), (769, 857), (720, 853)])
    s.fill([(776, 812.5), (832, 818), (832, 862), (776, 862)], within=[(771, 811), (832, 813), (832, 871), (771, 858)])
    s.sign("ALLFANTASY", [(8, 829), (108, 822)], [(8, 856), (108, 843)], WHITE, blur=0.9, alpha=0.8)
    s.sign("ALLFANTASY", *level(156, 290, 818, 839), WHITE, blur=0.7)
    s.sign("ALLFANTASY.AI", *level(548, 684, 819, 838), WHITE, blur=0.7)
    s.sign("ALLFANTASY", [(728, 823), (826, 826)], [(728, 842), (826, 857)], WHITE, blur=0.9, alpha=0.85)
    s.rub([(143, 878), (290, 878), (259, 897), (255, 906), (143, 905)], (126, 142), avoid=[[(250, 910), (290, 874), (340, 850), (340, 925)]])
    s.rub([(560, 878), (691, 878), (691, 908), (600, 911.5), (593, 897)], (693, 705), avoid=[[(600, 910), (560, 874), (520, 850), (520, 925)]])
    s.fill([(299, 883), (299, 899.4), (268, 899.4), (285, 890.5)], cloth="blue", within=[(299, 882), (318, 874), (318, 898.5), (299, 898.5)])
    s.fill([(541, 881), (556, 888), (583, 899.4), (541, 899.4)], cloth="blue", within=[(522, 874), (541, 881), (541, 898.5), (522, 898.5)])
    s.rub([(531, 901), (602, 901), (602, 924), (531, 924)], (519, 529), avoid=[[(500, 865), (640, 865), (640, 901), (500, 901)]])
    s.fill([(550, 874), (602, 874), (602, 901), (588, 896), (574, 889.5), (560, 883), (550, 878.4)], cloth="warm", avoid=[[(520, 870), (552, 881), (596, 902), (520, 902)]])
    s.fill([(554, 880.8), (592, 898.3), (592, 901.5), (554, 884.4)], within=[(530, 869.8), (602, 903), (602, 906), (530, 873.4)])


def c2c(s):
    # Two league shields, four teams' letters, and the birds on the ribbon.
    s.fill([(24, 659.5), (45, 662.5), (45, 683.4), (24, 681)], cloth="blue", within=[(0, 657), (50, 664), (50, 682), (0, 676)])
    s.fill([(28, 682.6), (45, 684.6), (38, 688), (32, 688)], cloth="dark", within=[(18, 681), (52, 686), (52, 697), (18, 695)])
    s.crest(33, 672, 17, blur=0.7, alpha=0.9)
    s.fill([(793, 842), (808, 838), (825, 844), (825, 880), (809, 888), (793, 880)], within=[(768, 840), (832, 837), (832, 892), (768, 886)])
    s.crest(809, 863, 30, blur=0.8, light=0.85, alpha=0.95)
    s.fill([(267, 761), (300, 760), (319, 763), (316, 775), (311, 787), (308, 808), (290, 811), (267, 802)], within=[(262, 756), (311, 756), (305, 814), (262, 814)])
    s.fill([(517, 761), (540, 760), (564, 773), (564, 795), (545, 810), (528, 810), (524, 796), (520, 778)], within=[(524, 755), (570, 755), (570, 815), (532, 815)])
    s.fill([(261, 837), (292, 837), (290, 848), (287.5, 858), (285, 872.5), (261, 872.5)], within=[(255, 835.5), (293, 835.5), (284, 876), (255, 876)])
    s.fill([(539, 837), (568, 837), (568, 874), (549, 874), (545, 855)], within=[(545, 836.5), (584, 836.5), (584, 876), (552, 876)])
    s.fill([(4, 844), (27, 842), (27, 884), (4, 886)], [(56, 842), (66, 841), (67, 880), (57, 880)], within=[(0, 841), (66, 838), (67, 884), (0, 888)])
    s.fill([(634, 560), (673, 555.3), (673, 572.6), (634, 578.4)], cloth="blue", within=[(625, 563), (690, 554.5), (690, 567.5), (625, 578)])
    s.fill([(766, 666.5), (800, 661.8), (800, 681.6), (766, 685.6)], cloth="blue", within=[(752, 672), (820, 663.5), (820, 676), (752, 684.5)])
    # The team pictures on the other boards.
    s.fill([(105, 670.8), (135, 674), (135, 690.4), (105, 687.4)], [(141, 674.6), (168, 677.6), (168, 693.8), (141, 691)], within=[(98, 671.5), (173, 678.5), (173, 691.5), (98, 685.5)])
    s.fill([(0, 523.5), (7, 525), (8, 539), (0, 538.5)], within=[(0, 523), (36, 531.5), (36, 546), (0, 538)])
    s.wash([(737, 549), (755, 544), (790, 536.2), (806, 532.8), (797, 546.6), (780, 550.6), (765, 553.9), (750, 557.2), (731, 560.4)], (734, 552), (803, 537))
    s.fill([(564, 684.5), (584, 684), (584, 695), (564, 695.5)], within=[(540, 684), (592, 682), (592, 693.5), (540, 696)])
    s.fill([(571, 568.3), (584, 568), (584, 577), (574, 578)], within=[(571, 567.5), (600, 567.5), (600, 579), (576, 580)])


def idp(s):
    # Both players' kit: a league shield and the maker's tick on the chest, the tick on the sleeve, the maker's name on the helmet.
    s.fill([(162, 407), (188, 402.5), (194, 407), (193, 411), (166, 416.5)], [(654, 404), (664, 402.5), (687, 405), (686, 412), (655, 411.5)], cloth="pale")
    s.fill([(182, 505), (199, 504), (198, 517), (191, 523), (183, 517)], [(645, 499), (662, 498), (661, 510), (653, 517), (646, 511)], cloth="dark")
    s.fill([(217, 506), (222, 505), (225, 510), (243, 502), (245, 505), (226, 517), (218, 515)], [(677, 506), (682, 505), (685, 508), (703, 503), (705, 506), (686, 516), (678, 513)], cloth="dark")
    s.fill([(287, 455), (291, 452), (296, 457), (298, 445), (301, 446), (302, 458), (298, 465), (292, 462)])
    s.fill([(545, 440), (549, 437.5), (551.5, 446), (558, 442.5), (561.5, 446), (553, 454), (548.5, 455), (546, 449)], avoid=[[(553, 430), (568, 430), (568, 443), (557, 442)], [(560, 440), (576, 440), (576, 472), (565, 472)]])
    # The tick on the ball carrier's glove.
    s.fill([(609.5, 586), (613, 584.5), (618, 585), (623, 590), (633, 595.5), (631.5, 599.5), (620, 596.5), (610, 591.5)], within=[(606, 583), (622, 583), (640, 590), (640, 594), (630, 604), (606, 604)])
    # The two helmets on the ground.
    s.fill([(47, 755), (57, 748), (61, 754), (74, 754), (67, 762), (70, 771), (59, 767), (50, 770), (51, 762)], within=[(38, 744), (84, 744), (76, 772), (40, 776)])
    s.fill([(764, 752), (774, 756), (777, 748), (783, 756), (788, 760), (786, 772), (777, 774), (766, 770), (768, 762)], within=[(758, 744), (792, 744), (796, 776), (762, 776)])


def king(s):
    # Two wrestling companies' belts: our crest goes on the plates.
    s.fill([(149, 189), (152.5, 163.5), (177, 156.5), (203, 151), (204.5, 179.5), (181, 185)], cloth="black", within=[(141, 160), (204, 145), (212, 178), (150, 199)])
    s.crest(177.5, 170.5, 22, blur=0.45, lean=-0.27)
    s.wash([(571.5, 383), (617, 383.5), (618, 419.5), (572, 419)], (606, 391), (575, 399))
    s.crest(594.5, 401.5, 28, blur=0.45)
    # The green ball's badge and letters, and the red one's lettering.
    s.fill([(82, 505), (88, 488), (99, 483), (119, 491), (121, 507), (109, 513), (87, 512.5)], [(86.5, 517), (107, 514.5), (122.5, 514), (123.5, 525), (109, 528), (88, 529)], cloth="green")
    s.crest(101, 502, 20, blur=0.5, alpha=0.95)
    s.fill([(553.5, 262), (573, 251), (599, 243.5), (604.5, 258), (584, 268), (561, 276)], cloth="red")
    s.laces((558, 267), (599, 252.5), 6, 9)


STILLS = {
    "football": (football, "Football.png", SPORT + "Football.png"),
    "hockey": (hockey, "Hockey.png", SPORT + "Hockey.png"),
    "soccer": (soccer, "Soccer.png", SPORT + "Soccer.png"),
    "basketball": (basketball, "Basketball.png", SPORT + "Basketball.png"),
    "c2c": (c2c, "league-type-c2c.png", CONCEPT + "C2C.png"),
    "idp": (idp, "league-type-idp.png", CONCEPT + "IDP.png"),
    "king": (king, "af-robot-king.png", "branding/allfantasy-robot-king.png"),
}

if __name__ == "__main__":
    args = sys.argv[1:]
    take = lambda flag, other: Path(args.pop(args.index(flag) + 1)) if flag in args else other  # noqa: E731
    to, source = take("--to", None), take("--from", PUBLIC)
    for name in [a for a in args if not a.startswith("--")] or STILLS:
        paint, *out = STILLS[name]
        still = Still(source / Path(out[0]).name)
        paint(still)
        still.save(*([to / Path(out[0]).name] if to else [PUBLIC / o for o in out]))
