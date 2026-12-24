"""The King of the Hill intro's score, made from scratch with numpy: no samples, so nothing to license.

Usage (render.mjs runs it): sound.py <out dir> <scene starts as JSON>. Writes intro.wav and loop.wav.
"""
import json
import sys
import wave

import numpy as np

SR = 48000
out, cut = sys.argv[1], json.loads(sys.argv[2])
rng = np.random.default_rng(5)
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

    def render(self, room=2.2):
        n = int(room * SR)
        tail = rng.standard_normal((n, 2)) * np.exp(-t_(room) * 6.2 / room)[:, None]
        tail = np.stack([highpass(lowpass(tail[:, c], 5200), 180) for c in (0, 1)], 1)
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


def tom(f=96):
    t = t_(0.5)
    return np.sin(2 * np.pi * np.cumsum(f + f * 0.7 * np.exp(-t * 32)) / SR) * np.exp(-t * 12) + lowpass(rng.standard_normal(len(t)), 2600) * np.exp(-t * 60) * 0.3


def saws(freqs, seconds, attack, release, bright, voices=5):
    t = t_(seconds)
    x = np.zeros(len(t))
    for f in freqs:
        for d in np.linspace(-0.006, 0.006, voices):
            top = int(min(26, 9000 / f))
            x += sum(np.sin(2 * np.pi * f * (1 + d) * k * t + rng.uniform(0, 6.28)) / k for k in range(1, top + 1))
    env = np.minimum(1, t / attack) * np.minimum(1, np.maximum(0, seconds - t) / release)
    return lowpass(x / (len(freqs) * voices), bright) * env


def brass(chord, seconds=1.1):
    t = t_(seconds)
    body = saws([hz(n) for n in chord], seconds, 0.035, seconds * 0.65, 1500)
    edge = saws([hz(n) for n in chord], seconds, 0.02, seconds * 0.8, 4200, 3)
    return (body + edge * np.exp(-t * 4) * 1.2) * 1.5


def bell(note, seconds=1.8):
    t, f = t_(seconds), hz(note)
    return np.sin(2 * np.pi * f * t + 1.6 * np.exp(-t * 5) * np.sin(2 * np.pi * f * 3.51 * t)) * np.exp(-t * 3.2) * 1.5


def sweep(seconds, up=True):
    t = t_(seconds)
    k = t / seconds if up else 1 - t / seconds
    n = rng.standard_normal(len(t))
    return (lowpass(n, 900) * (1 - k) + highpass(lowpass(n, 6500), 1200) * k) * k**2.2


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


# ── The intro ──
m = Mix(cut["end"])
beds = [
    ("hill", ["D2", "A2", "D3", "F3"], 900), ("score", ["A#1", "F2", "A#2", "D3"], 1000), ("bonus", ["F2", "C3", "F3", "A3"], 1300),
    ("fall", ["G1", "D2", "G2", "A#2"], 700), ("playoffs", ["A1", "E2", "A2", "C#3"], 1200), ("king", ["D2", "A2", "D3", "F#3", "A3"], 1700),
]
for i, (name, notes, bright) in enumerate(beds):
    end = cut[beds[i + 1][0]] if i + 1 < len(beds) else cut["end"]
    m.add(cut[name] - (0.1 if i else 0), saws([hz(n) for n in notes], end - cut[name] + 0.35, 0.25, 0.4, bright), 0.5, 0, 0.45)
for name in ("score", "bonus", "fall", "playoffs", "king"):
    m.add(cut[name] - 0.45, sweep(0.45), 0.24, 0, 0.3)
    m.add(cut[name], drum(), 0.72, 0, 0.3)

# 1. The crown falls and lands.
m.add(0.3, sweep(0.65), 0.34)
m.add(0.95, drum(1.25), 1.0, 0, 0.4)
m.add(0.95, brass(["D3", "A3", "D4", "F4"], 1.5), 0.85, 0, 0.4)
chord_run(m, 1.0, ["D5", "F5", "A5", "D6", "F6"], 0.17)
# 2. Scores climb, then the crown is taken.
s = cut["score"]
for i in range(8):
    m.add(s + 0.1 + i * 0.14, tom(84 + i * 7), 0.24 + i * 0.03, (-1) ** i * 0.4, 0.25)
m.add(s + 1.32, brass(["A#2", "F3", "A#3", "D4"], 1.1), 0.8, 0, 0.4)
m.add(s + 1.32, drum(), 0.7)
chord_run(m, s + 1.36, ["A#5", "D6", "F6"], 0.15)
# 3. Plus ten.
b = cut["bonus"]
m.add(b + 0.22, brass(["F3", "C4", "F4", "A4"], 1.3), 0.85, 0, 0.4)
chord_run(m, b + 0.26, ["C6", "F6", "A6", "C7"], 0.13, 0.07)
# 4. The crown is knocked off, and three stars go one by one.
f = cut["fall"]
m.add(f + 0.45, drum(1.3), 1.0, 0, 0.45)
m.add(f + 0.45, brass(["G2", "A#2", "C#3", "G3"], 1.5), 0.8, 0, 0.45)
for i, n in enumerate(["A#4", "G4", "D4"]):
    m.add(f + 0.62 + i * 0.13, sweep(0.5, up=False), 0.16, (i - 1) * 0.7)
    m.add(f + 1.3 + i * 0.13, tom(120 - i * 16), 0.5, (i - 1) * 0.6, 0.4)
    m.add(f + 1.3 + i * 0.13, bell(n, 1.2), 0.12, (i - 1) * 0.6, 0.6)
# 5. The bracket closes on the crown.
p = cut["playoffs"]
for i in range(8):
    m.add(p + 0.06 + i * 0.115, tom(78 + i * 9), 0.26 + i * 0.045, (-1) ** i * 0.5, 0.25)
m.add(p + 1.0, brass(["A2", "E3", "A3", "C#4", "E4"], 1.2), 0.9, 0, 0.4)
m.add(p + 1.0, drum(1.1), 0.85)
chord_run(m, p + 1.05, ["A5", "C#6", "E6", "A6"], 0.15)
# 6. The King.
k = cut["king"]
m.add(k + 0.02, drum(1.3), 0.8, 0, 0.5)
m.add(k + 0.05, brass(["D3", "A3", "D4", "F#4", "A4"], 2.4), 1.0, 0, 0.5)
m.add(k + 0.7, drum(0.9), 0.5, 0, 0.4)
chord_run(m, k + 0.25, ["D5", "F#5", "A5", "D6", "F#6", "A6"], 0.15, 0.09)
x = m.render()
fade = int(0.5 * SR)
x[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.4
save(f"{out}/intro.wav", x, 0.55)

# ── The loop: a soft bed whose last moments run into its first ──
n = cut["loop"]
m = Mix(n * 3)
for i in range(3):
    m.add(i * n, saws([hz(q) for q in ["D2", "A2", "D3", "F#3"]], n / 2 + 0.6, 0.6, 0.6, 900), 0.6, 0, 0.5)
    m.add((i + 0.5) * n, saws([hz(q) for q in ["A#1", "F2", "A#2", "D3"]], n / 2 + 0.6, 0.6, 0.6, 900), 0.6, 0, 0.5)
    chord_run(m, i * n + 1.0, ["D5", "F#5", "A5"], 0.09, 0.22)
    chord_run(m, i * n + 4.0, ["D5", "F5", "A#5"], 0.09, 0.22)
save(f"{out}/loop.wav", m.render()[int(n * SR) : int(2 * n * SR)], 0.4)
