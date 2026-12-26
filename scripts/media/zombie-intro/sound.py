"""The Zombie League intro's score. The instruments are in ../film_synth.py.

Usage (render.mjs runs it): sound.py <out dir> <scene starts as JSON>. Writes intro.wav.
"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from film_synth import SR, Mix, bell, brass, chord_run, crackle, drum, growl, heart, hz, save, saws, strings, sweep, toll  # noqa: E402

out, cut = sys.argv[1], json.loads(sys.argv[2])

m = Mix(cut["end"])
beds = [
    ("outbreak", ["C2", "G2", "C3", "D#3"], 800), ("whisperer", ["C#2", "G2", "C#3", "E3"], 750), ("turn", ["C2", "G2", "D#3", "F#3"], 900),
    ("serum", ["G#1", "D#2", "G#2", "C3"], 1400), ("season", ["F1", "C2", "F2", "G#2"], 850), ("human", ["C2", "G2", "C3", "D#3", "G3"], 1500),
]
for i, (name, notes, bright) in enumerate(beds):
    end = cut[beds[i + 1][0]] if i + 1 < len(beds) else cut["end"]
    m.add(cut[name] - (0.1 if i else 0), saws([hz(n) for n in notes], end - cut[name] + 0.35, 0.25, 0.4, bright), 0.5, 0, 0.45)
for name in ("whisperer", "turn", "serum", "season", "human"):
    m.add(cut[name] - 0.45, sweep(0.45), 0.24, 0, 0.3)
    m.add(cut[name], drum(), 0.6, 0, 0.3)

# 1. A bell over an empty stadium, and the title lands in two blows.
m.add(0.05, toll("C4"), 0.5, 0, 0.8)
m.add(0.5, drum(1.2), 0.95, 0, 0.4)
m.add(0.5, brass(["C3", "G3", "C4", "D#4"], 1.4), 0.75, 0, 0.4)
m.add(0.78, drum(1.0), 0.8, 0, 0.4)
m.add(1.2, growl(1.3, 70), 0.55, 0.35, 0.5)
# 2. The Whisperer: high strings, and a voice too low to be one.
w = cut["whisperer"]
m.add(w + 0.16, brass(["C#3", "G3", "C#4", "E4"], 1.5), 0.85, 0, 0.45)
m.add(w + 0.4, drum(1.2), 0.9, 0, 0.4)
m.add(w + 0.45, growl(1.7, 58), 0.85, -0.25, 0.5)
m.add(w + 0.9, strings(["C6", "C#6", "F#6"], 1.7), 0.2, 0.3, 0.7)
# 3. A heart that speeds up, the bite, and the heart is gone.
s, bite = cut["turn"], cut["bite"]
for at, g in ((0.1, 0.55), (0.55, 0.7), (0.93, 0.85)):
    m.add(s + at, heart(), g, 0, 0.15)
m.add(s + bite - 0.75, strings(["D#6", "E6", "A6"], 0.8, 3400), 0.24, 0, 0.6)
m.add(s + bite, drum(1.35), 1.0, 0, 0.45)
m.add(s + bite, brass(["C3", "F#3", "C4", "D#4", "A4"], 1.6), 0.85, 0, 0.45)
m.add(s + bite, crackle(1.5), 0.3, 0.3, 0.4)
m.add(s + bite + 0.35, growl(1.8, 66, 0.7), 0.95, 0.2, 0.5)
# 4. The cure: the same chord comes home to major, and the heart starts again.
c, cure = cut["serum"], cut["cure"]
m.add(c + 0.08, sweep(cure - 0.1), 0.3, 0, 0.4)
m.add(c + cure, drum(1.1), 0.85, 0, 0.4)
m.add(c + cure, brass(["G#2", "D#3", "G#3", "C4", "D#4"], 1.7), 0.95, 0, 0.45)
chord_run(m, c + cure + 0.05, ["G#5", "C6", "D#6", "G#6", "C7"], 0.14, 0.07)
for at in (0.62, 1.22):
    m.add(c + cure + at, heart(), 0.6, 0, 0.15)
# 5. The Horde, on foot. Their steps drag, so the beats land a little apart.
n = cut["season"]
for i in range(6):
    m.add(n + 0.08 + i * 0.31, drum(0.7), 0.42 + i * 0.05, 0, 0.35)
    m.add(n + 0.13 + i * 0.31, sweep(0.16, up=False), 0.15, (-1) ** i * 0.6, 0.3)
m.add(n + 0.1, growl(1.6, 80), 0.5, -0.6, 0.6)
m.add(n + 0.35, growl(1.5, 63), 0.55, 0.6, 0.6)
m.add(n + 0.1, brass(["F2", "C3", "F3", "G#3"], 1.5), 0.6, 0, 0.4)
# 6. Stay human.
h = cut["human"]
m.add(h + 0.12, drum(1.3), 0.95, 0, 0.5)
m.add(h + 0.12, brass(["C3", "G3", "C4", "D#4", "G4"], 2.2), 0.9, 0, 0.5)
m.add(h + 0.36, drum(1.0), 0.7, 0, 0.4)
m.add(h + 0.36, toll("C4"), 0.4, 0, 0.8)
chord_run(m, h + 0.5, ["C5", "D#5", "G5", "C6"], 0.13, 0.11)
for at in (1.15, 1.75):
    m.add(h + at, heart(), 0.6, 0, 0.15)
x = m.render()
fade = int(0.5 * SR)
x[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.4
save(f"{out}/intro.wav", x, 0.55)
