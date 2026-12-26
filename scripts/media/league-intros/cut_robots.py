"""Cuts the robot out of a create-page sport still and takes every brand mark off its kit.

    python scripts/media/league-intros/cut_robots.py hockey soccer basketball      (from the repo root)

Reads public/media/create-league/sports/thumbnail/<Sport>.png and writes art/<sport>.webp here, from the head to the
hips. The stills carry league, sponsor and kit-maker marks, so the films use these instead. The outlines and the marks
are traced by hand, in the still's own pixels (832 x 1248). Needs numpy and Pillow.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
STILLS = HERE.parents[2] / "public/media/create-league/sports/thumbnail"

# body: outlines, added together. ball: (x, y, rx, ry). holes: gaps the arena shows through. box: what is kept.
# marks: (outline, cloth). The fill comes only from cloth of that colour, so a stripe beside the mark cannot bleed in.
ROBOTS = {
    "hockey": {
        "still": "Hockey.png", "box": (256, 330, 600, 880),
        "body": [
            [(399, 344), (410, 341), (435, 341), (443, 347), (454, 359), (461, 370), (467, 378), (468, 395), (468, 424), (463, 421), (461, 442), (456, 446),
             (451, 456), (454, 465), (465, 459), (480, 458), (500, 461), (520, 468), (538, 482), (547, 495), (553, 512), (563, 537), (574, 570), (583, 615),
             (588, 635), (588, 657), (583, 677), (571, 706), (570, 722), (562, 740), (560, 772), (549, 788), (530, 801), (530, 850), (528, 880), (332, 880),
             (332, 862), (335, 825), (336, 790), (322, 801), (318, 806), (305, 805), (303, 800), (294, 817), (262, 880), (256, 880), (256, 866), (286, 815),
             (293, 798), (284, 773), (282, 745), (279, 737), (279, 722), (285, 710), (302, 706), (304, 692), (310, 662), (314, 632), (318, 610), (321, 590),
             (327, 565), (329, 537), (337, 512), (346, 495), (360, 485), (380, 477), (398, 474), (398, 467), (385, 456), (381, 447), (376, 427), (371, 429),
             (368, 407), (369, 387), (372, 374), (377, 365), (387, 351)],
        ],
        "holes": [[(327, 742), (341, 724), (339, 772), (333, 764)], [(424, 850), (430, 855), (433, 880), (421, 880)]],
        "marks": [
            ([(399, 483), (418, 483), (421, 497), (409, 504), (398, 499)], "blue"),
            ([(342, 540), (347, 525), (373, 517), (374, 523), (368, 537), (345, 542)], "blue"),
            ([(492, 468), (503, 463), (519, 469), (533, 480), (542, 487), (524, 492), (509, 488), (503, 477)], "gold"),
            ([(516, 545), (529, 534), (546, 534), (566, 538), (578, 585), (566, 588), (545, 587), (526, 587), (522, 572)], "blue"),
            ([(318, 572), (329, 562), (328, 600), (319, 606)], "blue"),
            ([(277, 720), (308, 715), (307, 735), (279, 742)], "blue"),
            ([(492, 702), (562, 710), (561, 733), (540, 731), (492, 720)], "blue"),
            ([(306, 769), (326, 767), (326, 778), (309, 781)], "blue"),
            ([(483, 760), (492, 760), (490, 777), (483, 779)], None),
            ([(332, 816), (353, 816), (355, 846), (342, 853), (332, 846)], "blue"),
            ([(436, 836), (497, 830), (496, 847), (438, 851)], "blue"),
        ],
    },
    "soccer": {
        "still": "Soccer.png", "box": (204, 266, 586, 895),
        "body": [
            [(407, 274), (419, 284), (411, 292), (416, 298), (435, 293), (429, 303), (431, 308), (446, 305), (460, 308), (467, 318), (477, 322), (482, 335),
             (478, 348), (474, 363), (471, 373), (471, 398), (457, 408), (458, 420), (454, 429), (449, 430), (446, 443), (444, 451), (450, 460), (453, 463),
             (460, 457), (480, 465), (513, 475), (525, 483), (539, 500), (549, 530), (560, 572), (565, 592), (560, 595), (562, 602), (570, 608), (576, 622),
             (576, 639), (571, 641), (573, 652), (570, 672), (558, 712), (553, 732), (549, 737), (549, 757), (546, 780), (541, 793), (523, 803), (511, 808),
             (516, 855), (520, 895), (328, 895), (332, 848), (336, 785), (340, 777), (341, 747), (347, 700), (350, 672), (349, 618), (321, 611), (305, 601),
             (309, 592), (314, 580), (320, 555), (327, 527), (340, 500), (360, 488), (382, 479), (390, 472), (397, 467), (393, 459), (389, 450), (384, 435),
             (379, 435), (372, 422), (370, 407), (356, 400), (354, 380), (347, 365), (350, 360), (340, 345), (339, 332), (349, 322), (351, 312), (361, 307),
             (385, 309), (394, 307), (385, 296), (400, 299), (404, 292), (396, 284)],
            [(309, 604), (300, 619), (292, 621), (260, 660), (246, 676), (225, 700), (211, 732), (216, 752), (224, 748), (240, 712), (258, 707), (265, 693),
             (324, 659), (325, 646), (336, 647), (342, 635), (341, 623), (348, 619), (321, 609)],
        ],
        "ball": (280.5, 748, 57, 57.5),
        "holes": [
            [(508, 600), (519, 612), (524, 643), (520, 665), (521, 712), (521, 724), (512, 730), (506, 730), (505, 711), (498, 670), (500, 643), (505, 622)],
            [(421, 878), (428, 895), (416, 895)],
            [(362, 322), (372, 319), (385, 320), (386, 327), (384, 336), (376, 339), (367, 335), (362, 329)],
            [(436, 324), (443, 321), (453, 320), (453, 328), (448, 335), (441, 335), (436, 330)],
            [(343, 334), (346, 331), (350, 340), (354, 349), (348, 345)], [(462, 338), (468, 331), (469, 338), (463, 348)],
        ],
        "marks": [
            ([(346, 542), (358, 524), (362, 520), (367, 522), (372, 538), (348, 545)], "blue"),
            ([(459, 460), (462, 456), (516, 472), (513, 484), (506, 492), (458, 476)], "blue"),
            ([(338, 504), (358, 486), (385, 477), (384, 485), (362, 494), (343, 505)], "blue"),
            ([(450, 743), (479, 745), (478, 755), (450, 755)], "blue"),
            ([(457, 872), (470, 856), (483, 856), (495, 872), (494, 883), (459, 884)], "blue"),
            ([(488, 780), (497, 780), (499, 796), (492, 802), (496, 808), (512, 807), (522, 900), (499, 900), (495, 855), (491, 810)], "blue"),
        ],
    },
    "basketball": {
        "still": "Basketball.png", "box": (204, 332, 586, 895),
        "body": [
            [(405, 341), (425, 343), (440, 350), (454, 367), (460, 380), (463, 402), (463, 418), (458, 427), (454, 441), (449, 441), (444, 451), (451, 467),
             (461, 459), (480, 467), (491, 467), (500, 474), (520, 477), (536, 492), (546, 515), (548, 538), (546, 542), (551, 550), (562, 580), (567, 602),
             (571, 607), (574, 613), (577, 627), (574, 640), (573, 650), (569, 677), (558, 710), (554, 730), (550, 738), (551, 760), (547, 780), (541, 792),
             (523, 800), (513, 804), (514, 835), (519, 877), (520, 895), (326, 895), (330, 850), (336, 775), (341, 745), (345, 717), (350, 707), (349, 686),
             (341, 677), (347, 655), (348, 626), (340, 626), (340, 638), (333, 650), (322, 643), (324, 655), (272, 693), (258, 706), (240, 712), (224, 748),
             (216, 754), (209, 730), (219, 702), (244, 677), (260, 660), (290, 624), (298, 621), (300, 612), (307, 601), (317, 570), (322, 552), (320, 532),
             (324, 510), (344, 494), (360, 485), (377, 482), (387, 472), (395, 465), (392, 457), (384, 455), (377, 443), (366, 427), (363, 412), (365, 380),
             (372, 367), (384, 349)],
        ],
        "ball": (276.5, 749.5, 56, 57),
        "holes": [
            [(508, 603), (521, 617), (524, 645), (521, 660), (521, 710), (519, 722), (512, 729), (508, 726), (505, 710), (499, 697), (499, 675), (505, 666), (506, 630)],
            [(424, 868), (430, 893), (430, 895), (417, 895)],
        ],
        "marks": [
            ([(352, 524), (355, 511), (381, 502), (384, 506), (361, 524)], "blue"),
            ([(412, 497), (454, 496), (454, 512), (412, 513)], "blue"),
            ([(526, 552), (540, 547), (553, 551), (567, 592), (556, 598), (538, 596), (532, 580)], None),
            ([(374, 689), (397, 689), (397, 710), (374, 710)], "blue"),
            ([(436, 742), (438, 727), (471, 720), (474, 726), (446, 745)], "blue"),
            ([(336, 728), (346, 728), (345, 746), (336, 746)], "blue"),
            ([(500, 838), (512, 832), (522, 836), (524, 884), (509, 874)], None),
            ([(239, 780), (290, 778), (290, 797), (239, 796)], None),
            ([(248, 794), (270, 795), (268, 805), (248, 802)], None),
            ([(286, 693), (304, 695), (304, 705), (286, 704)], None),
        ],
    },
}


def filled(size, outlines, ellipse=None):
    """The outlines as a mask, painted large and shrunk, so a slanted edge is smooth."""
    big = Image.new("L", (size[0] * 4, size[1] * 4))
    d = ImageDraw.Draw(big)
    for o in outlines:
        d.polygon([(x * 4 + 2, y * 4 + 2) for x, y in o], fill=255)
    if ellipse:
        x, y, rx, ry = ellipse
        d.ellipse([(x - rx) * 4, (y - ry) * 4, (x + rx) * 4, (y + ry) * 4], fill=255)
    return np.asarray(big.resize(size, Image.BOX), float) / 255


def spread(img, known, todo, rounds):
    """Fills todo smoothly from the known pixels around it. Pixels that are neither are ignored, not averaged in."""
    ys, xs = np.where(todo)
    if not len(ys):
        return img
    out, part = img.copy(), (slice(max(ys.min() - 2, 0), ys.max() + 3), slice(max(xs.min() - 2, 0), xs.max() + 3))
    o, w, t = out[part].copy(), known[part].astype(float), todo[part]
    o[t], w[t] = 0, 0
    for _ in range(rounds):
        p, q = np.pad(o * w[..., None], ((1, 1), (1, 1), (0, 0))), np.pad(w, 1)
        total = q[:-2, 1:-1] + q[2:, 1:-1] + q[1:-1, :-2] + q[1:-1, 2:]
        near = (p[:-2, 1:-1] + p[2:, 1:-1] + p[1:-1, :-2] + p[1:-1, 2:]) / np.maximum(total, 1e-6)[..., None]
        go = t & (total > 0)
        o[go], w[go] = near[go], 1
    out[part] = o
    return out


def box(x, r):
    for axis in (0, 1):
        c = np.cumsum(np.pad(x, [(r + 1, r) if a == axis else (0, 0) for a in range(x.ndim)], mode="edge"), axis=axis)
        n = c.shape[axis]
        x = (np.take(c, np.arange(2 * r + 1, n), axis) - np.take(c, np.arange(n - 2 * r - 1), axis)) / (2 * r + 1)
    return x


def matte(img, mask, r=5, eps=2e-4):
    """A guided filter: the traced edge moves on to the real edge in the picture."""
    mi, mp = box(img, r), box(mask, r)
    cov = box(img * mask[..., None], r) - mi * mp[..., None]
    var = box(img[..., :, None] * img[..., None, :], r) - mi[..., :, None] * mi[..., None, :] + eps * np.eye(3)
    a = np.linalg.solve(var, cov[..., None])[..., 0]
    return np.clip((box(a, r) * img).sum(-1) + box(mp - (a * mi).sum(-1), r), 0, 1)


def cut(name):
    robot = ROBOTS[name]
    x0, y0, x1, y1 = robot["box"]
    still = Image.open(STILLS / robot["still"]).convert("RGB")
    around = (slice(y0 - 12, y1 + 12), slice(x0 - 12, x1 + 12))
    shape = lambda outlines, ellipse=None: filled(still.size, outlines, ellipse)[around]  # noqa: E731
    img = np.asarray(still, float)[around] / 255
    mask = shape(robot["body"], robot.get("ball")) * (1 - shape(robot["holes"]))
    inside = mask > 0.5

    core = box(mask, 1) > 0.985  # clear of the edge, where the arena is mixed into the picture

    marks = np.zeros_like(inside)
    for outline, _ in robot["marks"]:
        marks |= shape([outline]) > 0.3
    grain = np.random.default_rng(7).normal(0, 0.006, img.shape[:2])[..., None]
    warm, clean = img[..., 0] - img[..., 2], img
    cloths = {"blue": warm < -0.12, "gold": warm > 0.2, None: True}
    for outline, cloth in robot["marks"]:
        todo = (shape([outline]) > 0.3) & inside
        clean = spread(clean, core & ~marks & cloths[cloth], todo, 260)
        clean[todo] += np.broadcast_to(grain, img.shape)[todo]

    alpha = matte(img, mask)
    alpha = np.clip((alpha - 0.12) / 0.76, 0, 1) * (box(mask, 3) > 0.02)
    # Past the core, the colour is carried out from the robot.
    clean = spread(clean, core, (box(mask, 5) > 0) & ~core, 40)
    rgba = np.dstack([np.clip(clean, 0, 1), alpha])[12:-12, 12:-12]
    (HERE / "art").mkdir(exist_ok=True)
    Image.fromarray((rgba * 255 + 0.5).astype(np.uint8), "RGBA").save(HERE / f"art/{name}.webp", quality=93, method=6)
    print(f"{name}: {x1 - x0} x {y1 - y0}")


for name in sys.argv[1:] or ROBOTS:
    cut(name)
