// The Mac's voice and its ear, in a process of their own so that nothing the walkthrough does can make them stutter.
// One player stays open and is handed silence until there is a song: a player started for each song took up to 20
// seconds to be heard on these Macs. (It is still the way out if the open one will not run.) A recorder on the same loopback tells how loud each second really was.
import { spawn } from "node:child_process";
import fs from "node:fs";

const RATE = 44100, CHUNK = Buffer.alloc((RATE / 10) * 4), LOOP = "BlackHole 2ch", songs = new Map(), files = new Map();
let now = null, gone = false, fails = 0, plain = null;

/** The samples of a 16-bit stereo WAV. */
export function samplesOf(b) {
  let at = 12;
  while (b.toString("latin1", at, at + 4) !== "data") { const n = b.readUInt32LE(at + 4); at += 8 + n + (n & 1); }
  return b.subarray(at + 8, Math.min(b.length, at + 8 + b.readUInt32LE(at + 4)));
}

function speak() {
  const sox = spawn("sox", ["-q", "--buffer", "4096", "-t", "raw", "-r", String(RATE), "-e", "signed", "-b", "16", "-c", "2", "-", "-t", "coreaudio", LOOP], { stdio: ["pipe", "ignore", "pipe"] });
  let open = true, says = ""; sox.stderr.on("data", (d) => (says += d)); sox.stdin.on("error", () => {});
  sox.on("exit", (code) => { open = false; if (gone) return; fails++; process.send({ said: `the voice stopped (${code}) ${says.slice(0, 200)}` }); if (fails < 4) setTimeout(speak, 1000); });
  const more = () => {
    if (!open) return;
    let b = CHUNK;
    if (now) { b = now.pcm.subarray(now.at, now.at + CHUNK.length); now.at += CHUNK.length; if (!b.length) { now = null; b = CHUNK; } }
    if (sox.stdin.write(b)) setTimeout(more, 50); else sox.stdin.once("drain", more);
  };
  more();
}

function listen() {
  const sox = spawn("sox", ["-q", "-t", "coreaudio", LOOP, "-t", "raw", "-r", "8000", "-e", "signed", "-b", "16", "-c", "1", "-"], { stdio: ["ignore", "pipe", "ignore"] });
  let left = Buffer.alloc(0);
  sox.stdout.on("data", (d) => {
    left = Buffer.concat([left, d]);
    for (; left.length >= 16000; left = left.subarray(16000)) { let e = 0; for (let i = 0; i < 16000; i += 2) e += (left.readInt16LE(i) / 32768) ** 2; process.send({ at: Date.now(), level: Math.round(Math.sqrt(e / 8000) * 1000) / 1000 }); }
  });
  sox.on("exit", () => { if (!gone) setTimeout(listen, 1000); });
}

if (process.send) {
  process.on("message", (m) => {
    if (m.load) { songs.set(m.load, samplesOf(fs.readFileSync(m.file))); files.set(m.load, m.file); }
    if (m.play) { const pcm = songs.get(m.play); now = pcm ? { pcm, at: 0 } : null; plain?.kill("SIGKILL"); plain = fails < 4 ? null : spawn("afplay", [files.get(m.play)], { stdio: "ignore" }); }
    if (m.hush) { now = null; plain?.kill("SIGKILL"); plain = null; }
  });
  process.on("disconnect", () => { gone = true; process.exit(0); });
  speak(); listen();
}
