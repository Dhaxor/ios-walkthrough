// The Mac's voice and its ear, in a process of their own so that nothing the walkthrough does can make them stutter.
// One player stays open and is handed silence until there is a song: a player started for each song took up to 20
// seconds to be heard on these Macs. A recorder on the same loopback tells how loud each second really was.
// When the app opens the microphone that it uses beside a video, the simulator sets the device up anew, and players and
// recorders from before that go silent without an error. So a song for a video gets a fresh pair (`fresh`), both are
// watched and started over when they stand still, and a song that is started over goes on where it would be by now.
// They get 25 seconds to be heard first: on these Macs it can take that long, and starting over too soon never ends.
// Between songs there is a very faint hiss, as in any real room. The app takes endless zeros for a dead microphone.
import { spawn } from "node:child_process";
import fs from "node:fs";

const RATE = 44100, CHUNK = Buffer.alloc((RATE / 10) * 4), LOOP = "BlackHole 2ch", STILL_MS = 5000, GRACE_MS = 25000, songs = new Map(), files = new Map();
let now = null, gone = false, plain = null, voice = null, ear = null, fed = Date.now(), heard = Date.now(), alive = Date.now(), grace = Date.now() + GRACE_MS, stuck = 0, pause = 700;
for (let i = 0; i < CHUNK.length; i += 4) { const x = Math.round((Math.random() - 0.5) * 16); CHUNK.writeInt16LE(x, i); CHUNK.writeInt16LE(x, i + 2); }
const say = (said) => process.send({ said });

/** The samples of a 16-bit stereo WAV. */
export function samplesOf(b) {
  let at = 12;
  while (b.toString("latin1", at, at + 4) !== "data") { const n = b.readUInt32LE(at + 4); at += 8 + n + (n & 1); }
  return b.subarray(at + 8, Math.min(b.length, at + 8 + b.readUInt32LE(at + 4)));
}

function speak() {
  const sox = spawn("sox", ["-q", "--buffer", "4096", "-t", "raw", "-r", String(RATE), "-e", "signed", "-b", "16", "-c", "2", "-", "-t", "coreaudio", LOOP], { stdio: ["pipe", "ignore", "pipe"] });
  let open = true, says = ""; voice = sox; fed = Date.now(); if (now) now.at = Math.round(((Date.now() - now.from) / 1000) * RATE) * 4; sox.stderr.on("data", (d) => (says += d)); sox.stdin.on("error", () => {});
  sox.on("exit", (code) => { open = false; if (gone) return; if (code) say(`the voice stopped (${code}) ${says.slice(0, 200)}`); setTimeout(speak, pause); });
  const more = () => {
    if (!open) return;
    let b = CHUNK; fed = Date.now();
    if (now) { b = now.pcm.subarray(now.at, now.at + CHUNK.length); now.at += CHUNK.length; if (!b.length) { now = null; b = CHUNK; } }
    if (sox.stdin.write(b)) setTimeout(more, 50); else sox.stdin.once("drain", more);
  };
  more();
}

function listen() {
  const sox = spawn("sox", ["-q", "-t", "coreaudio", LOOP, "-t", "raw", "-r", "8000", "-e", "signed", "-b", "16", "-c", "1", "-"], { stdio: ["ignore", "pipe", "ignore"] });
  let left = Buffer.alloc(0); ear = sox; heard = Date.now();
  sox.stdout.on("data", (d) => {
    left = Buffer.concat([left, d]);
    for (; left.length >= 16000; left = left.subarray(16000)) {
      let e = 0; for (let i = 0; i < 16000; i += 2) e += (left.readInt16LE(i) / 32768) ** 2;
      const level = Math.round(Math.sqrt(e / 8000) * 100000) / 100000;
      heard = Date.now(); if (level > 0) { alive = heard; grace = 0; stuck = 0; } process.send({ at: heard, level });
    }
  });
  sox.on("exit", () => { if (!gone) setTimeout(listen, pause); });
}

function watch() {
  const t = Date.now();
  if (t < grace) return;
  const deaf = t - heard > STILL_MS, dumb = t - fed > STILL_MS || t - alive > STILL_MS;
  if (!deaf && !dumb) return;
  grace = t + GRACE_MS; alive = heard = fed = t; stuck++;
  say(`the loopback stood still (${[deaf && "recorder", dumb && "voice"].filter(Boolean).join(" and ")}), started over, time ${stuck}`);
  ear?.kill("SIGKILL"); voice?.kill("SIGKILL");
  if (now && stuck > 1 && !plain) { say("afplay takes over"); plain = spawn("afplay", [now.file], { stdio: "ignore" }); plain.on("exit", () => (plain = null)); }
}

if (process.send) {
  process.on("message", (m) => {
    if (m.load) { songs.set(m.load, samplesOf(fs.readFileSync(m.file))); files.set(m.load, m.file); }
    if (m.play || m.hush) { now = null; plain?.kill("SIGKILL"); }
    if (m.play && songs.has(m.play)) now = { pcm: songs.get(m.play), at: 0, file: files.get(m.play), from: Date.now() };
    if (m.fresh) { pause = 50; grace = Date.now() + GRACE_MS; ear?.kill("SIGKILL"); voice?.kill("SIGKILL"); setTimeout(() => (pause = 700), 1000); }
  });
  process.on("disconnect", () => { gone = true; ear?.kill("SIGKILL"); voice?.kill("SIGKILL"); plain?.kill("SIGKILL"); process.exit(0); });
  speak(); listen(); setInterval(watch, 500);
}
