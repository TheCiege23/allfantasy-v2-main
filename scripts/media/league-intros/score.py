"""The scores for the films in this folder. The instruments are in ../film_synth.py.

Usage (render.mjs runs it): score.py <film> <out dir> <scene starts as JSON>. Writes intro.wav.
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from film_synth import SR, Mix, bell, brass, chord_run, drum, highpass, hz, lowpass, rng, save, saws, strings, sweep, t_  # noqa: E402

film, out, cut = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
m = Mix(cut["end"])


def log_drum(f, size=1.0):
    """A hollow log, struck with a stick."""
    t = t_(0.4)
    return (np.sin(2 * np.pi * f * t) * np.exp(-t * 15) + 0.45 * np.sin(2 * np.pi * f * 2.72 * t) * np.exp(-t * 32)) * size


def shaker(size=1.0):
    t = t_(0.11)
    return highpass(rng.standard_normal(len(t)), 4200) * np.sin(np.pi * t / t[-1]) ** 2 * size


def fire(seconds):
    """A torch: a low flutter with a few cracks in it."""
    t = t_(seconds)
    flutter = lowpass(rng.standard_normal(len(t)), 420) * (0.7 + 0.3 * np.sin(2 * np.pi * 7 * t))
    cracks = highpass(lowpass(rng.standard_normal(len(t)), 7000), 1500) * np.clip(lowpass((rng.random(len(t)) > 0.99985).astype(float), 160) * 90, 0, 1)
    return (flutter * 1.4 + cracks) * np.minimum(1, t / 0.2) * np.minimum(1, (seconds - t) / 0.3)


def beds(chords, gain=0.42):
    names = [name for name, _, _ in chords]
    for i, (name, notes, bright) in enumerate(chords):
        end = cut[names[i + 1]] if i + 1 < len(names) else cut["end"]
        m.add(cut[name] - (0.1 if i else 0), saws([hz(n) for n in notes], end - cut[name] + 0.35, 0.25, 0.4, bright), gain, 0, 0.45)
        if i:
            m.add(cut[name] - 0.45, sweep(0.45), 0.24, 0, 0.3)
            m.add(cut[name], drum(), 0.6, 0, 0.3)


def groove(start, end, step, gain):
    """Drums round a fire: logs, a skin on the one, a shaker between."""
    pattern = [(196, 1.0), None, (262, 0.6), (196, 0.7), None, (294, 0.8), (262, 0.6), None]
    for i in range(int((end - start) / step)):
        at, hit = start + i * step, pattern[i % 8]
        if hit:
            m.add(at, log_drum(hit[0], hit[1]), gain, 0.45 if i % 2 else -0.45, 0.3)
        if i % 4 == 0:
            m.add(at, drum(0.55), gain * 1.2, 0, 0.3)
        m.add(at + step / 2, shaker(), gain * 0.35, 0.2, 0.2)


def crowd(seconds, swell=0.0):
    """A full arena, a long way off: many voices at once. swell is where it roars, in seconds."""
    t = t_(seconds)
    noise = rng.standard_normal(len(t))
    voices = sum(highpass(lowpass(noise, f * 1.35), f * 0.74) * a for f, a in ((420, 1.0), (760, 0.8), (1350, 0.5), (2500, 0.22)))
    stir = lowpass(rng.standard_normal(len(t)), 3)
    level = 0.3 + 0.12 * stir / (np.abs(stir).max() + 1e-9)
    if swell:
        level = level + np.where(t < swell, 0.25 * np.clip(t / swell, 0, 1) ** 3, np.minimum(1, 0.25 + (t - swell) / 0.2) * np.exp(-np.maximum(0, t - swell) * 0.75))
    return voices * level * np.minimum(1, t / 0.4) * np.minimum(1, (seconds - t) / 0.5)


def clap(size=1.0):
    t = t_(0.22)
    hands = sum(np.where(t >= d, np.exp(-np.maximum(0, t - d) * 70), 0) for d in (0, 0.011, 0.021))
    return highpass(lowpass(rng.standard_normal(len(t)), 5200), 900) * (hands + 0.35 * np.exp(-t * 22)) * size


def clunk():
    """A bank of floodlights thrown on: a breaker, then the ring of the steel."""
    t = t_(0.5)
    return np.sin(2 * np.pi * 92 * t) * np.exp(-t * 26) * 0.9 + sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) * 0.14 for f, d in ((613, 13), (1187, 18), (2240, 26))) + highpass(rng.standard_normal(len(t)), 2600) * np.exp(-t * 120) * 0.5


def organ(chord, seconds):
    """The organ of a rink or a ballpark."""
    t = t_(seconds)
    x = sum(np.sin(2 * np.pi * hz(n) * k * t) * a for n in chord for k, a in ((1, 1), (2, 0.6), (3, 0.35), (4, 0.25), (6, 0.12)))
    return x / len(chord) * np.minimum(1, t / 0.012) * np.minimum(1, (seconds - t) / 0.06) * (1 + 0.04 * np.sin(2 * np.pi * 6.4 * t))


def goal_horn(seconds):
    t = t_(seconds)
    return np.tanh(saws([hz("A2") * 0.995, hz("C#3"), hz("E3") * 1.004], seconds, 0.05, 0.5, 1700) * 3.2) * (1 + 0.05 * np.sin(2 * np.pi * 5 * t))


def crack():
    """A bat meeting a ball: a hard edge, then the ring of the wood."""
    t = t_(0.3)
    return highpass(rng.standard_normal(len(t)), 1700) * np.exp(-t * 210) * 1.1 + sum(np.sin(2 * np.pi * f * t) * np.exp(-t * d) * a for f, d, a in ((410, 34, 0.55), (930, 46, 0.7), (1730, 70, 0.45), (2900, 110, 0.25)))


def whistle(seconds):
    """The referee: a high note with the pea rattling in it."""
    t = t_(seconds)
    pea = 0.62 + 0.38 * np.sign(np.sin(2 * np.pi * 34 * t))
    note = np.sin(2 * np.pi * 2560 * t + 1.6 * np.sin(2 * np.pi * 34 * t)) + 0.4 * np.sin(2 * np.pi * 2710 * t)
    return (note + 0.25 * highpass(lowpass(rng.standard_normal(len(t)), 5200), 2200)) * lowpass(pea, 300) * np.minimum(1, t / 0.015) * np.minimum(1, (seconds - t) / 0.05)


def thunder(seconds):
    """A strike close by: one crack, then the roll going away."""
    t = t_(seconds)
    noise = rng.standard_normal(len(t))
    roll = lowpass(noise, 150) * (0.65 + 0.35 * np.sin(2 * np.pi * 2.3 * t + 1)) * np.exp(-t * 1.7) * 5
    return (highpass(noise, 1500) * np.exp(-t * 26) * 0.7 + lowpass(noise, 600) * np.exp(-t * 7) * 1.6 + roll) * np.minimum(1, (seconds - t) / 0.3)


def firework(seconds=1.1):
    """A shell over the park: the thump, then the crackle coming down."""
    t = t_(seconds)
    noise = rng.standard_normal(len(t))
    crackle = highpass(noise, 3200) * (rng.random(len(t)) > 0.996).astype(float)
    return lowpass(noise, 190) * np.exp(-t * 6) * 3.2 + highpass(lowpass(crackle, 9000), 2400) * 2.2 * np.clip((t - 0.1) / 0.1, 0, 1) * np.exp(-np.maximum(0, t - 0.1) * 3.4)


def drums(kind, start, end, step, gain):
    """Each sport has its own beat. Sixteenths: k is the low drum, c the hands, s a shaker, l a log."""
    beat = {
        "hockey": "k.s.c.s.k.k.c.s.",
        "soccer": "k.sl.lk.l.sk.ls.",
        "basketball": "k.ssc.sk.sk.c.sk",
        "baseball": "k..sc.skk..sc.ss",
        "football": "k.scs.k.k.scs.cc",
    }[kind]
    for i in range(int((end - start) / step)):
        at, hit = start + i * step, beat[i % 16]
        if hit == "k":
            m.add(at, drum(0.6), gain, 0, 0.2)
        elif hit == "c":
            m.add(at, clap(), gain * 0.8, 0.1, 0.35)
        elif hit == "s":
            m.add(at, shaker(), gain * 0.5, 0.35, 0.15)
        elif hit == "l":
            m.add(at, log_drum(262 if i % 3 else 330, 0.8), gain * 0.7, -0.35, 0.3)


# The four chords of each sport film, one a scene, and the scale its six picks climb.
SPORTS = {
    "hockey": {
        "chords": (["D2", "A2", "D3", "F#3"], ["B1", "F#2", "B2", "D3"], ["G1", "D2", "G2", "B2"], ["D2", "A2", "D3", "F#3", "A3"]),
        "hits": (["D3", "A3", "D4", "F#4"], ["A2", "E3", "A3", "C#4"], ["D3", "A3", "D4", "F#4", "A4"]),
        "climb": ["D5", "E5", "F#5", "A5", "B5", "D6"], "step": 0.112,
    },
    "soccer": {
        "chords": (["G1", "D2", "G2", "B2"], ["E2", "B2", "E3", "G3"], ["C2", "G2", "C3", "E3"], ["G1", "D2", "G2", "B2", "D3"]),
        "hits": (["G2", "D3", "G3", "B3"], ["D3", "A3", "D4", "F#4"], ["G2", "D3", "G3", "B3", "D4", "G4"]),
        "climb": ["G4", "A4", "B4", "D5", "E5", "G5"], "step": 0.116,
    },
    "basketball": {
        "chords": (["E2", "B2", "E3", "G3"], ["C2", "G2", "C3", "E3"], ["A1", "E2", "A2", "C3"], ["E2", "B2", "E3", "G#3", "B3"]),
        "hits": (["E3", "B3", "E4", "G4"], ["B2", "F#3", "B3", "D#4"], ["E3", "B3", "E4", "G#4", "B4"]),
        "climb": ["E5", "G5", "A5", "B5", "D6", "E6"], "step": 0.15,
    },
    "baseball": {
        "chords": (["C2", "G2", "C3", "E3"], ["A1", "E2", "A2", "C3"], ["F1", "C2", "F2", "A2"], ["C2", "G2", "C3", "E3", "G3"]),
        "hits": (["C3", "G3", "C4", "E4"], ["G2", "D3", "G3", "B3"], ["C3", "G3", "C4", "E4", "G4"]),
        "climb": ["C5", "D5", "E5", "G5", "A5", "C6"], "step": 0.124,
    },
    "football": {
        "chords": (["A#1", "F2", "A#2", "D3"], ["G1", "D2", "G2", "A#2"], ["D#2", "A#2", "D#3", "G3"], ["A#1", "F2", "A#2", "D3", "F3"]),
        "hits": (["A#2", "F3", "A#3", "D4"], ["F2", "C3", "F3", "A3"], ["A#2", "F3", "A#3", "D4", "F4"]),
        "climb": ["A#4", "C5", "D5", "F5", "G5", "A#5"], "step": 0.118,
    },
}

sport = "soccer" if film == "bracket-path" else film.removesuffix("-tile")  # a tile plays its film without the words, to the same sound
if sport in SPORTS:
    song = SPORTS[sport]
    beds([(scene, chord, bright) for scene, chord, bright in zip(("welcome", "draft", "play", "title"), song["chords"], (1000, 1100, 1200, 1700))], 0.34)
    welcome, draft, play, title, step = cut["welcome"], cut["draft"], cut["play"], cut["title"], song["step"]
    # 1. The lights go on, one bank at a time, and there he is.
    m.add(0, crowd(draft + 0.3, cut["wake"]), 0.32, 0, 0.3)
    for i, at in enumerate(cut["lights"]):
        m.add(at, clunk(), 0.62, -0.6 + 0.4 * i, 0.5)
    m.add(cut["wake"], drum(1.25), 0.95, 0, 0.4)
    m.add(cut["wake"], brass(song["hits"][0], 1.5), 0.78, 0, 0.45)
    m.add(1.24, drum(), 0.7, 0, 0.4)
    drums(sport, 1.24, draft - 0.1, step, 0.4)
    # 2. Six picks, one step higher each time.
    last = draft + cut["card"] + 5 * cut["each"]
    drums(sport, draft + 0.06, last - 0.05, step, 0.3)
    for i, note in enumerate(song["climb"]):
        at = draft + cut["card"] + i * cut["each"]
        m.add(at, drum(0.7), 0.55, 0, 0.3)
        m.add(at, clap(0.8), 0.32, -0.4 + 0.4 * (i % 3), 0.3)
        m.add(at, bell(note), 0.16, -0.4 + 0.4 * (i % 3), 0.6)
    m.add(last + 0.12, brass(song["hits"][1], 1.2), 0.66, 0, 0.45)
    chord_run(m, last + 0.16, song["climb"][2:], 0.11, 0.06)
    # 3. The shot. The music holds its breath until it lands.
    shot, hit = play + cut["shot"], play + cut["hit"]
    m.add(play, crowd(title - play + 0.3, cut["hit"] + 0.05), 0.62, 0, 0.3)
    m.add(shot, log_drum(118, 1.3), 0.8, 0, 0.3)
    m.add(shot, clap(1.2), 0.45, 0, 0.3)
    m.add(shot + 0.05, sweep(hit - shot - 0.05), 0.3, 0.2, 0.3)
    if sport == "hockey":
        m.add(hit, goal_horn(1.7), 0.42, 0, 0.5)
        for i, chord in enumerate((["D4", "F#4"], ["D4", "F#4"], ["G4", "B4"], ["A4", "D5"])):
            m.add(hit + 0.62 + i * 0.224, organ(chord, 0.19 if i < 3 else 0.7), 0.24, 0.3, 0.6)
    elif sport == "soccer":
        m.add(hit, highpass(rng.standard_normal(int(0.4 * SR)), 1800) * np.exp(-t_(0.4) * 12), 0.4, 0.3, 0.4)
    elif sport == "baseball":
        m.add(shot, crack(), 1.0, 0, 0.5)
        for wait, side in ((0.12, -0.4), (0.42, 0.6), (0.8, 0.1)):
            m.add(hit + wait, firework(), 0.4, side, 0.4)
        for i, chord in enumerate((["C4", "E4"], ["F4", "A4"], ["E4", "G4"], ["G4", "C5"])):
            m.add(hit + 0.66 + i * 0.248, organ(chord, 0.2 if i < 3 else 0.62), 0.24, 0.3, 0.6)
    elif sport == "football":
        m.add(shot, lowpass(rng.standard_normal(int(0.16 * SR)), 900) * np.exp(-t_(0.16) * 34), 1.1, 0, 0.3)
        for wait, long in ((0.16, 0.16), (0.4, 0.42)):
            m.add(hit + wait, whistle(long), 0.1, 0.35, 0.35)
        for i, chord in enumerate((["F3", "A#3"], ["F3", "A#3"], ["A#3", "D#4"], ["A#3", "D4", "F4"])):
            m.add(hit + 0.94 + i * 0.236, brass(chord, 0.2 if i < 3 else 0.7), 0.36, 0.2, 0.5)
    else:
        m.add(hit + 0.02, highpass(lowpass(rng.standard_normal(int(0.34 * SR)), 7500), 2200) * np.sin(np.pi * t_(0.34) / 0.34) ** 1.4, 0.7, 0, 0.35)
    m.add(hit, drum(1.25), 0.95, 0, 0.45)
    m.add(hit, brass(song["hits"][0], 1.3), 0.7, 0, 0.45)
    drums(sport, hit + 4 * step, title - 0.1, step, 0.38)
    # 4. The cup.
    m.add(title, crowd(cut["end"] - title, 0.3), 0.42, 0, 0.3)
    m.add(title + 0.12, drum(1.3), 0.95, 0, 0.5)
    m.add(title + 0.12, brass(song["hits"][2], 2.5), 0.95, 0, 0.5)
    m.add(title + 0.36, drum(), 0.75, 0, 0.4)
    chord_run(m, title + 0.5, song["climb"], 0.12, 0.09)
    drums(sport, title + 0.36 + 4 * step, cut["end"] - 0.7, step, 0.32)
elif film in ("c2c", "idp"):
    c2c = film == "c2c"
    beds([(scene, chord, bright) for scene, chord, bright in zip(("welcome", "two", "three", "title"), (
        (["F2", "C3", "F3", "A3"], ["D2", "A2", "D3", "F3"], ["A#1", "F2", "A#2", "D3"], ["F2", "C3", "F3", "A3", "C4"]) if c2c else
        (["E2", "B2", "E3", "G3"], ["C2", "G2", "C3", "E3"], ["A1", "E2", "A2", "C3"], ["E2", "B2", "E3", "G3", "B3"])), (1000, 1050, 1200, 1700))], 0.38)
    hits = (["F2", "C3", "F3", "A3"], ["A#2", "F3", "A#3", "D4"], ["F3", "C4", "F4", "A4"]) if c2c else (["E2", "B2", "E3", "G3"], ["A2", "E3", "A3", "C4"], ["E3", "B3", "E4", "G4"])
    climb = ["F4", "G4", "A4", "C5", "D5", "F5"] if c2c else ["E4", "G4", "A4", "B4", "D5", "E5"]
    two, three, title, step = cut["two"], cut["three"], cut["title"], 0.122
    # 1. Lightning, and the king is standing in it.
    m.add(cut["strike"] - 0.45, sweep(0.45), 0.3, 0.3, 0.4)
    m.add(cut["strike"], thunder(2.4), 0.8, 0.25, 0.5)
    m.add(cut["strike"], drum(1.3), 0.95, 0, 0.45)
    m.add(cut["strike"], brass(hits[0], 1.5), 0.8, 0, 0.45)
    m.add(cut["strike"] + 0.28, drum(), 0.7, 0, 0.4)
    drums("football", 1.24, two - 0.1, step, 0.36)
    # 2. College and pro in turn, one step higher each time; or a tackle, a sack and an interception.
    drums("football", two + 0.06, two + cut["card"] + 5 * cut["each"], step, 0.28)
    for i, note in enumerate(climb):
        at = two + cut["card"] + i * cut["each"]
        if not c2c and i % 2:
            continue
        m.add(at, drum(0.7 if c2c else 1.0), 0.6, 0, 0.3)
        m.add(at, clap(0.9), 0.34, -0.4 if c2c and i % 2 == 0 else 0.4, 0.3)
        m.add(at, bell(note), 0.17, -0.5 if c2c and i % 2 == 0 else 0.5, 0.6)
    m.add(two + 2.0, brass(hits[0], 1.1), 0.62, 0, 0.45)
    # 3. The strike that turns the card, or brings the third line of the defense.
    turn = three + cut["turn"]
    m.add(three + 0.1, sweep(cut["turn"] - 0.1), 0.34, 0, 0.4)
    m.add(turn, thunder(1.9), 0.75, -0.2, 0.5)
    m.add(turn, drum(1.3), 0.95, 0, 0.45)
    m.add(turn, brass(hits[1], 1.5), 0.85, 0, 0.45)
    chord_run(m, turn + 0.08, climb[1:], 0.14, 0.08)
    drums("football", turn + 3 * step, title - 0.1, step, 0.34)
    # 4. The king again.
    m.add(title + 0.12, thunder(2.6), 0.7, 0.2, 0.5)
    m.add(title + 0.12, drum(1.3), 0.95, 0, 0.5)
    m.add(title + 0.12, brass(hits[2], 2.4), 0.92, 0, 0.5)
    m.add(title + 0.36, drum(), 0.75, 0, 0.4)
    chord_run(m, title + 0.5, climb, 0.12, 0.09)
    drums("football", title + 0.36 + 4 * step, cut["end"] - 0.7, step, 0.3)
elif film in ("c2c-tile", "idp-tile"):
    root = ["F2", "C3", "F3", "A3"] if film == "c2c-tile" else ["E2", "B2", "E3", "G3"]
    m.add(0, saws([hz(n) for n in root], cut["end"] + 0.2, 0.5, 0.6, 900), 0.4, 0, 0.5)
    m.add(cut["strike"] - 0.5, sweep(0.5), 0.26, 0.3, 0.4)
    m.add(cut["strike"], thunder(2.8), 0.85, 0.2, 0.5)
    m.add(cut["strike"], drum(1.3), 0.9, 0, 0.5)
    m.add(cut["strike"], brass(root, 1.7), 0.6, 0, 0.5)
elif film == "survivor":
    beds([
        ("island", ["D2", "A2", "D3", "F3"], 900), ("tribe", ["D2", "A2", "D3", "E3"], 1100), ("council", ["C#2", "G2", "C#3", "E3"], 700),
        ("merge", ["A#1", "F2", "A#2", "D3"], 1300), ("survive", ["D2", "A2", "D3", "F3", "A3"], 1500),
    ])
    # 1. Two torches, and the drums start up behind them.
    m.add(0, fire(2.8), 0.3, 0.4, 0.3)
    m.add(0.5, drum(1.2), 0.95, 0, 0.4)
    m.add(0.5, brass(["D3", "A3", "D4", "F4"], 1.4), 0.7, 0, 0.4)
    m.add(0.78, drum(), 0.8, 0, 0.4)
    groove(1.15, cut["tribe"] - 0.05, 0.155, 0.34)
    # 2. The columns climb with the drums; the safe tribe gets the bells.
    s = cut["tribe"]
    groove(s + 0.05, s + 1.7, 0.155, 0.42)
    m.add(s + 0.35, sweep(1.35), 0.22, 0, 0.3)
    m.add(s + 1.75, drum(1.1), 0.85, 0, 0.4)
    m.add(s + 1.75, brass(["D3", "A3", "D4", "F#4"], 1.4), 0.75, 0, 0.45)
    chord_run(m, s + 1.78, ["D5", "F#5", "A5", "D6"], 0.13, 0.07)
    # 3. A vote, a vote, a vote, a vote. Then the torch goes out and the music goes with it.
    c, dark = cut["council"], cut["out"]
    m.add(c, fire(dark), 0.36, 0.5, 0.3)
    m.add(c + 0.1, brass(["C#3", "G3", "C#4"], 1.3), 0.55, 0, 0.45)
    for i in range(4):
        m.add(c + 0.72 + i * 0.36, log_drum(147, 1.2), 0.55, -0.2, 0.6)
    m.add(c + dark - 0.8, strings(["C#6", "D6", "G6"], 0.85, 3200), 0.2, 0, 0.6)
    m.add(c + dark, sweep(0.55, up=False), 0.55, 0.5, 0.5)
    m.add(c + dark, drum(1.35), 1.0, 0, 0.55)
    # 4. The tribes come together on one chord.
    g, join = cut["merge"], cut["join"]
    m.add(g + 0.05, sweep(join - 0.08), 0.32, 0, 0.4)
    m.add(g + join, drum(1.2), 0.95, 0, 0.45)
    m.add(g + join, brass(["A#2", "F3", "A#3", "D4", "F4"], 1.6), 0.9, 0, 0.45)
    chord_run(m, g + join + 0.05, ["A#4", "D5", "F5", "A#5"], 0.13, 0.08)
    groove(g + join + 0.3, cut["survive"] - 0.05, 0.155, 0.36)
    # 5. Who is left?
    e = cut["survive"]
    m.add(e, fire(3.0), 0.32, 0.3, 0.3)
    m.add(e + 0.12, drum(1.3), 0.95, 0, 0.5)
    m.add(e + 0.12, brass(["D3", "A3", "D4", "F4", "A4"], 2.3), 0.9, 0, 0.5)
    m.add(e + 0.36, drum(), 0.75, 0, 0.4)
    groove(e + 0.75, cut["end"] - 0.55, 0.155, 0.36)
elif film == "survivor-guilly":
    beds([
        ("island", ["D2", "A2", "D3", "F3"], 900), ("tribe", ["F2", "C3", "F3", "A3"], 1100), ("chop", ["C#2", "G2", "C#3", "E3"], 620),
        ("idol", ["A#1", "F2", "A#2", "D3"], 1300), ("survive", ["D2", "A2", "D3", "F3", "A3"], 1500),
    ])
    # 1. Torches on the beach, drums, and one bell that does not belong to an island.
    m.add(0, fire(2.7), 0.3, 0.4, 0.3)
    m.add(0.5, drum(1.2), 0.95, 0, 0.4)
    m.add(0.5, brass(["D3", "A3", "D4", "F4"], 1.4), 0.7, 0, 0.4)
    m.add(0.78, drum(), 0.8, 0, 0.4)
    m.add(0.78, bell("D4", 2.4), 0.16, 0.3, 0.6)
    groove(1.15, cut["tribe"] - 0.05, 0.155, 0.34)
    # 2. Two tribes climb; one of them gets the bells.
    s, won = cut["tribe"], cut["won"]
    groove(s + 0.05, s + won - 0.05, 0.155, 0.42)
    m.add(s + 0.35, sweep(won - 0.4), 0.22, 0, 0.3)
    m.add(s + won, drum(1.1), 0.85, 0, 0.4)
    m.add(s + won, brass(["F3", "C4", "F4", "A4"], 1.4), 0.75, 0, 0.45)
    chord_run(m, s + won + 0.03, ["F5", "A5", "C6", "F6"], 0.13, 0.07)
    # 3. A drum roll, a breath, and the blade.
    c, fall = cut["chop"], cut["fall"]
    m.add(c, fire(3.6), 0.3, 0.5, 0.3)
    m.add(c + 0.12, brass(["C#3", "G3", "C#4"], 1.0), 0.55, 0, 0.45)
    for i in range(22):
        m.add(c + 0.25 + i * 0.058, drum(0.35), 0.12 + 0.022 * i, 0, 0.3)
    m.add(c + fall - 0.2, sweep(0.2, up=False), 0.6, 0.3, 0.3)
    ring = t_(1.1)
    m.add(c + fall - 0.02, highpass(rng.standard_normal(len(ring)), 5200) * np.exp(-ring * 9), 0.34, 0.2, 0.5)
    m.add(c + fall - 0.02, sum(np.sin(2 * np.pi * f * ring) for f in (2210, 3140, 4470)) * np.exp(-ring * 6) / 3, 0.13, 0.2, 0.6)
    m.add(c + fall, drum(1.5), 1.1, 0, 0.55)
    m.add(c + fall, brass(["C#2", "G2", "C#3"], 1.5), 0.7, 0, 0.5)
    # 4. The idol lights up.
    d, save_at = cut["idol"], cut["save"]
    m.add(d + 0.05, sweep(save_at - 0.08), 0.3, 0, 0.4)
    m.add(d + save_at, drum(1.1), 0.85, 0, 0.45)
    m.add(d + save_at, brass(["A#2", "F3", "A#3", "D4", "F4"], 1.6), 0.85, 0, 0.45)
    chord_run(m, d + save_at + 0.04, ["A#4", "D5", "F5", "A#5", "D6"], 0.13, 0.07)
    groove(d + save_at + 0.35, cut["survive"] - 0.05, 0.155, 0.34)
    # 5. Who is left?
    e = cut["survive"]
    m.add(e, fire(3.0), 0.32, 0.3, 0.3)
    m.add(e + 0.12, drum(1.3), 0.95, 0, 0.5)
    m.add(e + 0.12, brass(["D3", "A3", "D4", "F4", "A4"], 2.3), 0.9, 0, 0.5)
    m.add(e + 0.36, drum(), 0.75, 0, 0.4)
    groove(e + 0.75, cut["end"] - 0.55, 0.155, 0.36)
elif film == "survivor-guilly-tile":
    fall = cut["fall"]
    m.add(0, fire(cut["end"]), 0.45, 0.4, 0.3)
    for i in range(18):
        m.add(0.45 + i * 0.058, drum(0.35), 0.12 + 0.024 * i, 0, 0.3)
    m.add(fall - 0.2, sweep(0.2, up=False), 0.6, 0.3, 0.3)
    ring = t_(1.1)
    m.add(fall - 0.02, highpass(rng.standard_normal(len(ring)), 5200) * np.exp(-ring * 9), 0.34, 0.2, 0.5)
    m.add(fall, drum(1.5), 1.1, 0, 0.55)
    m.add(fall, brass(["C#2", "G2", "C#3"], 1.6), 0.6, 0, 0.5)
    for i in range(7):  # the ratchet that winds the blade back up
        m.add(cut["wind"] + 0.1 + i * 0.25, log_drum(420 + 18 * i, 0.5), 0.22, 0.2, 0.25)
elif film.startswith("draft-"):
    # One room, one chord under it. Each team has a note, so the picks play the order they are made in: a linear draft
    # repeats its tune, and a snake's comes back down.
    kind, hit, end = film[6:], cut["hit"], cut["end"]
    root = {"snake": ["D2", "A2", "D3", "F3"], "linear": ["D2", "A2", "D3", "F#3"], "auto": ["C2", "G2", "C3", "D#3"], "offline": ["G1", "D2", "G2", "B2"]}[kind]
    team = {"snake": ["D5", "F5", "G5", "A5", "C6", "D6"], "linear": ["D5", "E5", "F#5", "A5", "B5", "D6"], "auto": ["C5", "D#5", "F5", "G5", "A#5", "C6"], "offline": ["G5", "A5", "B5", "D6", "E6", "G6"]}[kind]
    m.add(0, saws([hz(n) for n in root], end + 0.2, 0.35, 0.5, 1150), 0.4, 0, 0.45)
    m.add(hit, drum(1.2), 0.9, 0, 0.4)
    m.add(hit, brass([n[:-1] + str(int(n[-1]) + 1) for n in root], 1.3), 0.72, 0, 0.45)
    m.add(hit, sweep(0.5), 0.18, 0, 0.3)
    for i, at in enumerate(cut["picks"]):
        if kind == "offline":  # a pen on paper
            t = t_(0.34)
            m.add(at + 0.06, highpass(rng.standard_normal(len(t)), 2600) * (0.55 + 0.45 * np.sin(2 * np.pi * 13 * t)) * np.sin(np.pi * t / t[-1]), 0.11, (cut["column"][i] - 2.5) / 5, 0.2)
        else:
            m.add(at, bell(team[cut["column"][i]], 1.3), 0.1 if kind != "auto" else 0.075, (cut["column"][i] - 2.5) / 4, 0.4)
            m.add(at, log_drum(196 + 12 * cut["column"][i], 0.7), 0.3 if kind != "auto" else 0.2, (cut["column"][i] - 2.5) / 4, 0.25)
    if kind in ("snake", "linear"):
        for at in cut["rounds"]:
            m.add(at, drum(0.9), 0.65, 0, 0.35)
    for i, at in enumerate(cut["typed"]):
        m.add(at, bell(team[i % 6], 1.0), 0.085, (i % 6 - 2.5) / 4, 0.4)
    last = max(cut["typed"] or cut["picks"]) + 0.35
    m.add(last - 0.35, sweep(0.35), 0.2, 0, 0.3)
    m.add(last, drum(1.25), 0.9, 0, 0.45)
    m.add(last, brass([n[:-1] + str(int(n[-1]) + 1) for n in root], min(2.0, end - last)), 0.85, 0, 0.5)
    chord_run(m, last + 0.05, team[::2] + team[-1:], 0.11, 0.08)
elif film == "dynasty":
    beds([
        ("welcome", ["D2", "A2", "D3", "F#3"], 1100), ("keep", ["B1", "F#2", "B2", "D3"], 1000), ("rookies", ["G1", "D2", "G2", "B2"], 1300),
        ("trade", ["A1", "E2", "A2", "C#3"], 1200), ("build", ["D2", "A2", "D3", "F#3", "A3"], 1700),
    ])
    # 1. The doors of the hall open.
    m.add(0.5, drum(1.2), 0.9, 0, 0.45)
    m.add(0.5, brass(["D3", "A3", "D4", "F#4"], 1.5), 0.8, 0, 0.45)
    m.add(0.78, drum(), 0.8, 0, 0.4)
    chord_run(m, 1.2, ["A5", "D6", "F#6"], 0.11, 0.1)
    # 2. Three seasons, one step higher each time.
    k = cut["keep"]
    for i, chord in enumerate((["B2", "F#3", "B3", "D4"], ["C#3", "F#3", "C#4", "E4"], ["D3", "F#3", "D4", "F#4"])):
        m.add(k + 0.35 + i * 0.8, drum(0.9), 0.7, 0, 0.4)
        m.add(k + 0.35 + i * 0.8, brass(chord, 0.85), 0.62, 0, 0.4)
        chord_run(m, k + 0.37 + i * 0.8, [("F#5", "D6"), ("G#5", "E6"), ("A5", "F#6")][i], 0.12, 0.07)
    # 3. The rookie arrives.
    r = cut["rookies"]
    m.add(r + 0.08, sweep(0.54), 0.36, 0, 0.4)
    m.add(r + 0.62, drum(1.2), 0.95, 0, 0.45)
    m.add(r + 0.62, brass(["G2", "D3", "G3", "B3", "D4"], 1.6), 0.9, 0, 0.45)
    chord_run(m, r + 0.66, ["G5", "B5", "D6", "G6"], 0.14, 0.07)
    # 4. One goes, one comes, and they land together.
    d = cut["trade"]
    m.add(d + 0.45, sweep(0.75), 0.28, 0, 0.4)
    m.add(d + 0.45, bell("E5"), 0.12, -0.6, 0.6)
    m.add(d + 1.2, bell("A5"), 0.14, 0.6, 0.6)
    m.add(d + 1.2, drum(1.1), 0.85, 0, 0.4)
    m.add(d + 1.2, brass(["A2", "E3", "A3", "C#4", "E4"], 1.3), 0.8, 0, 0.45)
    # 5. The crown.
    b = cut["build"]
    m.add(b + 0.12, drum(1.3), 0.95, 0, 0.5)
    m.add(b + 0.12, brass(["D3", "A3", "D4", "F#4", "A4"], 2.4), 0.95, 0, 0.5)
    m.add(b + 0.36, drum(), 0.75, 0, 0.4)
    chord_run(m, b + 0.5, ["D5", "F#5", "A5", "D6", "F#6"], 0.13, 0.1)
    m.add(b + 1.5, drum(0.9), 0.6, 0, 0.5)

x = m.render()
fade = int(0.5 * SR)
x[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.4
save(f"{out}/intro.wav", x, 0.55)
