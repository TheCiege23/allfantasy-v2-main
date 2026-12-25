"""The Zombie League intro's score, made from scratch with numpy: no samples, so nothing to license.

Usage (render.mjs runs it): sound.py <out dir> <scene starts as JSON>. Writes intro.wav.
"""
import json
import sys
import wave

import numpy as np

SR = 48000
out, cut = sys.argv[1], json.loads(sys.argv[2])
rng = np.random.default_rng(13)
NOTE = {n: 2 ** ((i - 9) / 12) * 440 for i, n in enumerate("C C# D D# E F F# G G# A A# B".split())}


def hz(name):
    return NOTE[name[:-1]] * 2.0 ** (int(name[-1]) - 4)


def t_(seconds):
    return np.arange(int(seconds * SR)) / SR


def lowpass(x, cutoff, order=2):
    """A gentle FFT low-pass; every sound here is short, so the whole clip is filtered at once."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / (1 + (f / cutoff) ** (2 * order)) ** 0.5, len(x))


def highpass(x, cutoff):
    return x - lowpass(x, cutoff)


class Mix:
    def __init__(self, seconds):
        self.dry = np.zeros((int(seconds * SR), 2))
        self.wet = np.zeros_like(self.dry)

    def add(self, at, x, gain=1.0, pan=0.0, send=0.3):
        i = int(round(at * SR))
        if i < 0:
            x, i = x[-i:], 0
        x = x[: max(0, len(self.dry) - i)]
        lr = np.stack([x * np.cos((pan + 1) * np.pi / 4), x * np.sin((pan + 1) * np.pi / 4)], 1) * gain * 1.414
        self.dry[i : i + len(x)] += lr
        self.wet[i : i + len(x)] += lr * send

    def render(self, room=2.8):
        n = int(room * SR)
        tail = rng.standard_normal((n, 2)) * np.exp(-t_(room) * 6.2 / room)[:, None]
        tail = np.stack([highpass(lowpass(tail[:, c], 4200), 180) for c in (0, 1)], 1)
        tail /= np.sqrt((tail**2).sum(0))
        size = len(self.dry) + n
        wet = np.fft.irfft(np.fft.rfft(self.wet, size, axis=0) * np.fft.rfft(tail, size, axis=0), size, axis=0)
        return self.dry + wet[: len(self.dry)] * 0.9


def drum(size=1.0):
    """A big low drum: a falling sine with a skin slap on the front."""
    t = t_(1.5)
    body = np.sin(2 * np.pi * np.cumsum(44 + 62 * np.exp(-t * 17)) / SR) * np.exp(-t * 3.4)
    slap = lowpass(rng.standard_normal(len(t)), 1500) * np.exp(-t * 34)
    return (np.tanh(body * 1.9) * 0.5 + slap * 1.1) * size


def heart(size=1.0):
    """One beat of a heart, both halves, with enough upper body for a phone speaker to carry it."""
    x = np.zeros(int(0.6 * SR))
    for at, f, g in ((0, 62, 1.0), (0.17, 52, 0.7)):
        t = t_(0.34)
        thump = np.sin(2 * np.pi * np.cumsum(f + f * 1.6 * np.exp(-t * 40)) / SR) * np.exp(-t * 13)
        i = int(at * SR)
        x[i : i + len(t)] += np.tanh(thump * 3.2) * g
    return x * size


def saws(freqs, seconds, attack, release, bright, voices=5, wobble=0.0):
    t = t_(seconds)
    x = np.zeros(len(t))
    for f in freqs:
        for d in np.linspace(-0.007, 0.007, voices):
            phase = np.cumsum(f * (1 + d) * (1 + wobble * np.sin(2 * np.pi * (4.6 + d * 60) * t))) / SR
            top = int(min(26, 9000 / f))
            x += sum(np.sin(2 * np.pi * k * phase + rng.uniform(0, 6.28)) / k for k in range(1, top + 1))
    env = np.minimum(1, t / attack) * np.minimum(1, np.maximum(0, seconds - t) / release)
    return lowpass(x / (len(freqs) * voices), bright) * env


def brass(chord, seconds=1.1):
    t = t_(seconds)
    body = saws([hz(n) for n in chord], seconds, 0.035, seconds * 0.65, 1500)
    edge = saws([hz(n) for n in chord], seconds, 0.02, seconds * 0.8, 4200, 3)
    return (body + edge * np.exp(-t * 4) * 1.2) * 1.5


def strings(notes, seconds, bright=2600):
    """High strings, bowed close to the bridge: the sound of something behind you."""
    return saws([hz(n) for n in notes], seconds, seconds * 0.45, 0.3, bright, 3, 0.006) * 1.2


def bell(note, seconds=2.2):
    t, f = t_(seconds), hz(note)
    return np.sin(2 * np.pi * f * t + 1.6 * np.exp(-t * 5) * np.sin(2 * np.pi * f * 3.51 * t)) * np.exp(-t * 2.6) * 1.5


def toll(note):
    """A church bell: the partials of a real one, which are not in tune with each other."""
    t, f = t_(3.2), hz(note)
    parts = ((0.5, 0.5, 0.9), (1, 1, 1.2), (1.19, 0.7, 1.5), (1.5, 0.35, 2.0), (2, 0.6, 2.1), (2.74, 0.35, 3.0), (3.76, 0.2, 4.2))
    return sum(np.sin(2 * np.pi * f * m * t) * a * np.exp(-t * d) for m, a, d in parts) * 0.5


def sweep(seconds, up=True):
    t = t_(seconds)
    k = t / seconds if up else 1 - t / seconds
    n = rng.standard_normal(len(t))
    return (lowpass(n, 900) * (1 - k) + highpass(lowpass(n, 6500), 1200) * k) * k**2.2


def growl(seconds, f=74.0, drop=0.55):
    """A throat with nobody in it: a rough low buzz through two moving vowels."""
    t = t_(seconds)
    k = t / seconds
    rough = np.cumsum(rng.standard_normal(len(t)))
    rough = lowpass(rough - rough.mean(), 38)
    pitch = f * (1 - drop * k * 0.5) * (1 + 0.05 * rough / (np.abs(rough).max() + 1e-9))
    buzz = 2 * ((np.cumsum(pitch) / SR) % 1) - 1
    buzz *= 0.65 + 0.35 * np.sin(2 * np.pi * np.cumsum(27 - 9 * k) / SR)
    buzz += 0.4 * lowpass(rng.standard_normal(len(t)), 2400)
    dark = highpass(lowpass(buzz, 520), 210)
    wide = highpass(lowpass(buzz, 1500), 760)
    return (dark * (1.2 - 0.5 * k) + wide * np.sin(np.pi * k) * 0.8) * np.minimum(1, t / 0.12) * np.minimum(1, (seconds - t) / 0.35)


def crackle(seconds):
    """Electricity: noise let through in bursts."""
    t = t_(seconds)
    gate = lowpass((rng.random(len(t)) > 0.9992).astype(float), 190) * 60
    return highpass(lowpass(rng.standard_normal(len(t)), 7800), 1700) * np.clip(gate, 0, 1) * np.exp(-t * 2.2 / seconds)


def chord_run(mix, at, notes, gain, gap=0.055, pan=0.5):
    for i, n in enumerate(notes):
        mix.add(at + i * gap, bell(n), gain, pan * np.sin(i * 2.1), 0.7)


def save(path, x, level):
    # A phone speaker plays little under 200 Hz, so the low end is trimmed before the level is set.
    x = np.stack([x[:, c] - 0.45 * lowpass(x[:, c], 110) for c in (0, 1)], 1)
    x = np.tanh(x / np.abs(x).max() * 1.6) / np.tanh(1.6) * level
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())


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
