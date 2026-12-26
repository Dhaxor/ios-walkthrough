"""Test sounds: python3 sounds.py <folder>"""
import math, random, struct, sys, wave

out = sys.argv[1]

def write(name, seconds, rate, sample):
    with wave.open(f"{out}/{name}", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
        w.writeframes(b"".join(struct.pack("<h", int(32000 * sample(i / rate))) for i in range(int(seconds * rate))))

def string(hz):
    # A held string: the first five harmonics, each quieter.
    return lambda t: 0.45 * sum(math.sin(2 * math.pi * hz * k * t) / k for k in range(1, 6)) / 1.6

write("tone-a.wav", 14, 44100, string(110.0))
write("tone-sharp.wav", 14, 44100, string(112.0))
write("Too Short.wav", 5, 22050, string(220.0))
noise = [random.randint(-9, 9) for _ in range(80000)]
with wave.open(f"{out}/hiss.wav", "wb") as w:  # forty minutes of a very quiet room
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
    for _ in range(240): w.writeframes(struct.pack("<80000h", *noise))
write("Silence.wav", 12, 22050, lambda t: 0)
with wave.open(f"{out}/Very Long.wav", "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
    w.writeframes(bytes(2 * 8000 * 11 * 60))
open(f"{out}/Broken.m4a", "w").write("This is not a sound file.\n" * 40)
