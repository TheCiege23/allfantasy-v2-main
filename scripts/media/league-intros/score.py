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


if film == "survivor":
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
else:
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
