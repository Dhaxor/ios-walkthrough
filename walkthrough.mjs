// Taps through the app on a simulator. Every check prints PASS or FAIL and lands
// in out/results.json; every screen is photographed. A step that breaks is
// recorded, the app is started again, and the next step carries on.
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import { PNG } from "pngjs";
import { remote } from "webdriverio";
import { realPlayerInSafari, standIn } from "./standin.mjs";

const { UDID, BUNDLE_ID, WDA_APP, SIZE = "large" } = process.env;
const only = (process.env.STEPS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
const small = SIZE === "small";
const OUT = "out", FILES = "work/files";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - T0) / 1000).toFixed(1)}s`, ...a);
const say = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
const results = [], facts = {};
const save = () => fs.writeFileSync(`${OUT}/results.json`, JSON.stringify({ size: SIZE, results, facts }, null, 1));
const put = (kind, name, detail = "") => { results.push({ kind, name, detail }); console.log(`${kind} ${name}${detail ? `: ${detail}` : ""}`); save(); };
const check = (name, ok, detail) => { put(ok ? "PASS" : "FAIL", name, detail); return ok; };
const note = (name, detail) => put("NOTE", name, detail);
const simctl = (...a) => execFileSync("xcrun", ["simctl", ...a], { encoding: "utf8", timeout: 90000 });
const pred = (p) => `-ios predicate string:${p}`;

const driver = await remote({
  hostname: "127.0.0.1", port: 4723, path: "/", logLevel: "error", connectionRetryTimeout: 900000, connectionRetryCount: 0,
  capabilities: {
    platformName: "iOS", "appium:automationName": "XCUITest", "appium:udid": UDID, "appium:bundleId": BUNDLE_ID,
    "appium:noReset": true, "appium:newCommandTimeout": 900, "appium:wdaLaunchTimeout": 300000, "appium:simulatorStartupTimeout": 600000,
    "appium:waitForIdleTimeout": 0,
    ...(WDA_APP ? { "appium:usePreinstalledWDA": true, "appium:prebuiltWDAPath": WDA_APP } : {}),
  },
});
// The hand never stops moving, so never wait for the screen to be still.
await driver.updateSettings({ waitForIdleTimeout: 0, animationCoolOffTimeout: 0, snapshotMaxDepth: 80 });
const win = await driver.getWindowRect();
log("session ready", JSON.stringify(win));

let n = 1;
async function shot(name, wait = 400) {
  await sleep(wait);
  const file = `${OUT}/${String(n++).padStart(2, "0")}-${name}.png`;
  // Never blocking: a picture can take over a minute here, and the stand-in's server lives in this same process.
  const t = Date.now();
  try { await promisify(execFile)("xcrun", ["simctl", "io", UDID, "screenshot", file], { timeout: 120000 }); } catch (e) { log("no shot", name, say(e)); }
  if (Date.now() - t > 8000) log("a slow picture", name, `${Math.round((Date.now() - t) / 1000)} s`);
  return file;
}
const find = async (sel, timeout = 12000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const el = await driver.$(sel).catch(() => null);
    if (el && !el.error && (await el.isExisting().catch(() => false))) return el;
    if (Date.now() > end) return null;
    await sleep(250);
  }
};
const see = async (id, timeout = 15000) => { const el = await find(`~${id}`, timeout); if (!el) throw new Error(`never saw ${id}`); return el; };
const has = async (id, timeout = 1500) => !!(await find(`~${id}`, timeout));
const tap = async (id, timeout = 12000) => { const el = await see(id, timeout); await el.click(); await sleep(450); log("tapped", id); };
const read = async (id, what = "label", timeout = 6000) => { const el = await find(`~${id}`, timeout); return el ? String((await el.getAttribute(what).catch(() => "")) ?? "") : ""; };
const attr = (tag, k) => new RegExp(`\\b${k}="([^"]*)"`).exec(tag)?.[1] ?? "";
const plain = (s) => s.replace(/&amp;/g, "&").replace(/&#10;/g, " ").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
async function tree(name) {
  const xml = await driver.getPageSource();
  if (name) fs.writeFileSync(`${OUT}/${name}.xml`, xml);
  return [...xml.matchAll(/<XCUIElementType(\w+)\b([^>]*)>/g)].map(([, type, t]) => ({ type, name: plain(attr(t, "name")), label: plain(attr(t, "label")), value: plain(attr(t, "value")), visible: attr(t, "visible") === "true", x: +attr(t, "x"), y: +attr(t, "y"), w: +attr(t, "width"), h: +attr(t, "height") }));
}
async function drag(up = true, far = 0.4) {
  const x = Math.round(win.width / 2), a = Math.round(win.height * (up ? 0.65 : 0.35)), b = Math.round(a + win.height * far * (up ? -1 : 1));
  await driver.performActions([{ type: "pointer", id: "f", parameters: { pointerType: "touch" }, actions: [{ type: "pointerMove", duration: 0, x, y: a }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 80 }, { type: "pointerMove", duration: 350, x, y: b }, { type: "pause", duration: 120 }, { type: "pointerUp", button: 0 }] }]);
  await driver.releaseActions().catch(() => {}); await sleep(900);
}
/** Scrolls until the thing is well on the screen, then taps it. */
async function reach(id) {
  for (let i = 0; i < 9; i++) {
    const el = await find(`~${id}`, i ? 600 : 6000);
    const r = el ? await driver.getElementRect(el.elementId).catch(() => null) : null;
    if (r && r.y > 50 && r.y + r.height < win.height * 0.82) return el;
    await drag(!(r && r.y <= 50), 0.32);
  }
  return see(id, 500);
}
const seconds = (s) => { const m = /(\d+):(\d+) of/.exec(s); return m ? +m[1] * 60 + +m[2] : NaN; };
const place = async () => seconds(await read("player-scrubber", "value"));
/** How fast the song moves, against the clock on the wall: from one change of the second to another, and how long it took to begin. */
async function pace(ms = 9000) {
  const tick = async (was, most) => { const end = Date.now() + most; let v = was; while (v === was && Date.now() < end) v = await place(); return [v, Date.now()]; };
  const t0 = Date.now(), first = await place(), [a, ta] = await tick(first, 9000); await sleep(ms);
  const held = await place(), [b, tb] = await tick(held, 2600);
  return { from: a, to: b, rate: Math.round(((b - a) / ((tb - ta) / 1000)) * 100) / 100, began: Math.round((ta - t0) / 100) / 10 };
}
/** Moves the song to a part of itself, 0 to 1. */
async function goTo(part) {
  const r = await driver.getElementRect((await see("player-scrubber")).elementId);
  await driver.execute("mobile: tap", { x: r.x + r.width * part, y: r.y + r.height / 2 }); await sleep(700);
}
/** A message on the screen that says this. */
const said = async (word, timeout = 6000) => { const el = await find(pred(`type == "XCUIElementTypeStaticText" AND label CONTAINS "${word}"`), timeout); return el ? String(await el.getAttribute("label").catch(() => "")) : ""; };
/** The app's own short message, wherever it is shown. It leaves after a few seconds, so it is looked for at once. */
const toastSays = async (timeout = 6000) => {
  // Asked for in one go: on a slow machine it can be gone between finding it and reading it.
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) {
    const e = await driver.findElement("accessibility id", "toast").catch(() => null), id = e && Object.values(e)[0];
    if (typeof id === "string" && !e.error) return String((await driver.getElementAttribute(id, "label").catch(() => "")) || "a message that left before it could be read");
  }
  return "";
};
/** How far down the screen a text stands: a page that opened part way down has it too high. */
const topOf = async (label) => { const el = await find(pred(`type == "XCUIElementTypeStaticText" AND label == "${label}"`), 4000); return el ? Math.round((await el.getLocation()).y) : -1; };
/** The free songs are counted in the phone's keychain: an empty one is a new phone. */
async function freshSongs() { hush(); simctl("terminate", UDID, BUNDLE_ID); simctl("keychain", UDID, "reset"); await launch(); await see("songs", 60000); }
/** Shuts the system's share sheet the way a thumb would: a tap above it. */
async function shutShare(name) {
  await driver.execute("mobile: tap", { x: win.width / 2, y: win.height * 0.2 }); await sleep(1500);
  let open = !!(await find(pred('name == "UIActivityContentView"'), 300));
  if (open) { await drag(false, 0.6); await sleep(1200); open = !!(await find(pred('name == "UIActivityContentView"'), 300)); }
  check(`${name}: the share sheet shuts and the song is still there`, !open && (await has("player-menu", 2000)));
  if (open) { await launch(); await openSample("blue-hour"); }
}
/** Share of pixels that changed between two pictures, in a band of the screen. */
function moved(a, b, y0, y1) {
  const p = PNG.sync.read(fs.readFileSync(a)), q = PNG.sync.read(fs.readFileSync(b));
  let diff = 0, all = 0;
  for (let y = Math.round(p.height * y0); y < p.height * y1; y += 3) for (let x = 0; x < p.width; x += 3) { const i = (y * p.width + x) * 4; all++; if (Math.abs(p.data[i] - q.data[i]) + Math.abs(p.data[i + 1] - q.data[i + 1]) + Math.abs(p.data[i + 2] - q.data[i + 2]) > 60) diff++; }
  return Math.round((diff / all) * 1000) / 10;
}
/** The Mac's song on the loopback. One player per song: a recorder and a player that stays open were tried too, and
 *  kept stalling on these busy machines. Ending later than its length means that it was heard that much late. */
let song = null, hiss = null; const songs = [];
const hush = () => { song?.kill("SIGKILL"); song = null; };
const playOut = (file) => {
  hush(); const mine = { file, from: clockNow(), to: null }; songs.push(mine); log("the Mac plays", file);
  song = spawn("afplay", [`${FILES}/${file}`], { stdio: "ignore" }); song.on("exit", (code) => { if (code === 0) mine.to = clockNow(); });
};
const lengthOf = (file) => { try { return Math.round(+/estimated duration: ([\d.]+)/.exec(execFileSync("afinfo", [`${FILES}/${file}`]).toString())[1]); } catch { return NaN; } };
/** How the last song went. */
const sounded = () => { const l = songs.at(-1); return !l ? "no song" : l.to === null ? `still playing, or stopped, ${clockNow() - l.from}s after it was asked for` : `over ${l.to - l.from}s after it was asked for; it has ${lengthOf(l.file)}s`; };
/** A very faint hiss, as in any real room: the app takes endless zeros for a dead microphone. */
const room = () => { if (!hiss || hiss.exitCode !== null) hiss = spawn("afplay", [`${FILES}/hiss.wav`], { stdio: "ignore" }); };
const clockNow = () => Math.round((Date.now() - T0) / 1000);

async function alert(want, name, timeout = 6000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const buttons = await driver.execute("mobile: alert", { action: "getButtons" }).catch(() => null);
    if (Array.isArray(buttons) && buttons.length) {
      const text = await driver.getAlertText().catch(() => "");
      await shot(name, 100);
      const b = buttons.find((x) => want.test(x)) ?? buttons.at(-1);
      await driver.execute("mobile: alert", { action: "accept", buttonLabel: b }).catch((e) => log("alert", say(e)));
      await sleep(700);
      return { text: text.replace(/\s+/g, " "), buttons, pressed: b };
    }
    await sleep(300);
  }
  return null;
}
async function audit(screen) {
  try {
    const found = await driver.execute("mobile: performAccessibilityAudit", { auditTypes: ["XCUIAccessibilityAuditTypeSufficientElementDescription", "XCUIAccessibilityAuditTypeHitRegion", "XCUIAccessibilityAuditTypeTextClipped", "XCUIAccessibilityAuditTypeContrast", "XCUIAccessibilityAuditTypeElementDetection"] });
    (facts.audit ??= {})[screen] = (found ?? []).map((f) => `${f.compactDescription} | ${String(f.element ?? f.elementDescription ?? "").slice(0, 160)}`);
    note(`accessibility ${screen}`, `${(found ?? []).length} remarks`);
  } catch (e) { note(`accessibility ${screen}`, `audit failed: ${say(e)}`); }
}
const launch = async () => { simctl("launch", "--terminate-running-process", UDID, BUNDLE_ID); await sleep(1200); };
async function home() {
  hush();
  if (!(await has("tab-songs", 1000))) await launch();
  await tap("tab-songs"); await see("songs");
}
async function pickFile(word) {
  const cell = pred(`type == "XCUIElementTypeCell" AND (label CONTAINS "${word}" OR name CONTAINS "${word}")`);
  const end = Date.now() + 120000;
  for (let go = 0; Date.now() < end; ) {
    const c = await find(cell, 700);
    if (c) {
      const r = await driver.getElementRect(c.elementId).catch(() => null);
      // The last row can lie under the picker's own tab bar.
      if (r && r.y + r.height * 0.3 > win.height * 0.82) { await drag(true, 0.25); continue; }
      if (r && r.y < win.height * 0.2) { await drag(false, 0.25); continue; }
      // Three ways of tapping, because the system's picker does not always take the first.
      const way = r ? ["a tap", "a press", "a click"][go % 3] : "a click"; go++;
      const x = r && Math.round(r.x + r.width / 2), y = r && Math.round(r.y + r.height * 0.25);
      if (way === "a tap") await driver.execute("mobile: tap", { x, y });
      else if (way === "a press") { await driver.performActions([{ type: "pointer", id: "f", parameters: { pointerType: "touch" }, actions: [{ type: "pointerMove", duration: 0, x, y }, { type: "pointerDown", button: 0 }, { type: "pause", duration: 140 }, { type: "pointerUp", button: 0 }] }]).catch((e) => log("press", say(e))); await driver.releaseActions().catch(() => {}); }
      else await c.click().catch((e) => log("click", say(e)));
      // Copying the file takes a moment, and a second tap would start it over: gone means taken.
      if (go > 3) break;
      for (const t = Date.now(); Date.now() - t < (go === 1 ? 25000 : 10000); ) {
        const open = await find(pred('type == "XCUIElementTypeButton" AND label == "Open" AND enabled == 1'), 100);
        if (open) await open.click().catch(() => {});
        if (!(await find(cell, 100))) { (facts.picker ??= []).push(`${word}: ${way}`); log("the picker took", way); return; }
        await sleep(500);
      }
      continue;
    }
    const here = await find(pred('type == "XCUIElementTypeCell" AND (label BEGINSWITH "On My iPhone" OR name CONTAINS "On My iPhone")'), 400);
    if (here) { await here.click(); await sleep(900); continue; }
    const browse = await find(pred('type == "XCUIElementTypeButton" AND label == "Browse"'), 400);
    if (browse) await browse.click();
    await sleep(900);
  }
  const shown = !!(await find(cell, 500)); await tree(`picker-${word.replace(/\W/g, "")}`);
  const cancel = await find(pred('type == "XCUIElementTypeButton" AND label == "Cancel"'), 500); let shut = false;
  if (cancel) { await cancel.click().catch(() => {}); await sleep(2500); shut = !(await find(cell, 500)); }
  throw new Error(shown ? `the Files picker showed ${word} and took no tap on it; its Cancel ${shut ? "works" : "doesn't work either"}` : `the Files picker never showed ${word}`);
}
/** Opens the listening screen and hands it a file. */
async function giveFile(word) {
  await tap("tab-listen");
  const a = await alert(/^(Allow|OK)$/, "microphone-question", facts.microphone ? 600 : 6000);
  if (a) facts.microphone = a;
  await tap("listen-file"); await sleep(1200);
  for (let go = 1; ; go++) try { return await pickFile(word); } catch (e) {
    // The picker takes the tap, but on these machines the phone's index of files sometimes answers "no such item" for a file
    // that it shows. The file goes in anew, under a new number, and the picker and the index are started over.
    if (go > 2) throw e;
    note(`the Files picker was stuck, try ${go}`, say(e)); await launch();
    const dir = process.env.FILES_DIR, name = dir && fs.readdirSync(dir).find((f) => f.includes(word));
    if (name) { fs.rmSync(`${dir}/${name}`); await sleep(1500); fs.copyFileSync(`work/files/${name}`, `${dir}/${name}`); }
    for (const p of ["DocumentManager.Service", "LocalStorageFileProvider"]) try { execFileSync("pkill", ["-9", "-f", p]); } catch {}
    simctl("launch", UDID, "com.apple.DocumentsApp"); await sleep(9000);
    await launch(); await tap("tab-listen"); await tap("listen-file"); await sleep(4000);
  }
}
/** Bar by bar, what the chart says. */
async function chart() {
  if (!(await has("chart", 800))) await tap("player-face");
  await see("chart");
  const all = (await tree()).filter((e) => /^chart-\d+-/.test(e.name)).map((e) => e.label);
  await tap("player-face");
  return [...new Set(all)];
}
/** How much of one list of chords is in the other, in the same order, whatever the bars are numbered. */
const inOrder = (a, b) => {
  const x = a.map((s) => s.replace(/^Bar \d+, /, "")), y = b.map((s) => s.replace(/^Bar \d+, /, "")); let row = new Array(y.length + 1).fill(0);
  for (const c of x) { const next = [0]; y.forEach((d, j) => next.push(c === d ? row[j] + 1 : Math.max(row[j + 1], next[j]))); row = next; }
  return Math.round((row.at(-1) / Math.max(1, x.length, y.length)) * 100);
};
const alike = (a, b) => { const s = new Set(b); return Math.round((a.filter((x) => s.has(x)).length / Math.max(1, a.length, b.length)) * 100); };
async function openSample(id) { const el = await reach(`sample-sample-${id}`); await el.click(); await see("player"); await sleep(900); }

let plan = {
  async onboarding() {
    await see("welcome", 60000); await shot("welcome", 1500); await audit("welcome");
    await tap("welcome-start"); if (!(await has("onb-instrument", 9000)) && (await has("welcome-start", 500))) { note("the first tap was missed", "tapped again"); await tap("welcome-start"); } await see("onb-instrument"); await shot("onb-instrument", 700);
    await tap("onb-instrument-next"); await see("onb-hand"); await tap("skin-s5"); await shot("onb-hand", 900);
    await tap("onb-hand-next"); await see("onb-level"); await tap("level-some"); await shot("onb-level");
    await tap("onb-level-next"); await see("onb-try"); const a = await shot("onb-try", 900);
    await tap("try-play"); await sleep(2500);
    let plays = await read("try-play"); const t = Date.now(); while (plays !== "Pause" && Date.now() - t < 20000) { await sleep(400); plays = await read("try-play"); }
    check("the first song plays", plays === "Pause", `${plays}, after ${Math.round((Date.now() - t) / 1000)} s more`);
    await sleep(2500); const b = await shot("onb-try-playing", 0);
    check("the hand moves in onboarding", moved(a, b, 0.25, 0.85) > 1, `${moved(a, b, 0.25, 0.85)}% of the picture changed`);
    await tap("onb-try-next"); await see("paywall"); await shot("paywall-first", 1200);
  },
  async paywall() {
    if (!(await has("paywall", 800))) { await home(); await tap("tab-you"); await tap("you-plus"); await see("paywall"); }
    facts.paywall = { buy: await read("paywall-buy"), note: await read("paywall-no-prices", "label", 800), plans: (await tree("paywall")).filter((e) => /^plan-/.test(e.name)).map((e) => e.label) };
    note("paywall says", JSON.stringify(facts.paywall));
    await audit("paywall");
    // There is no App Store account here, so nothing can be bought: this is about how it fails.
    await (await see("paywall-buy")).click();
    const toast = await toastSays(45000); await shot("paywall-message", 0);
    const asked = await alert(/cancel|not now|ok/i, "paywall-buy-system", 5000);
    await shot("paywall-after-buy", 100);
    facts.buy = { asked, toast }; note("buying without a store", JSON.stringify(facts.buy));
    check("a purchase that can't happen says so", /weren.t charged/.test(toast) || !!asked, toast || JSON.stringify(asked));
    check("the paywall survives a failed purchase", await has("paywall", 2000));
    await tap("paywall-not-now"); await see("songs"); await shot("songs-empty", 900); await audit("songs");
    check("a new person sees the empty shelf", await has("songs-empty"));
  },
  async player() {
    await home(); await openSample("porch-light"); const a = await shot("player");
    facts.porch = await chart();
    check("the sample's chart shows", facts.porch.length > 30, `${facts.porch.length} chords`);
    await tap("player-play"); const p = await pace(); const b = await shot("player-playing", 0);
    check("a song plays at its own speed", p.rate > 0.85 && p.rate < 1.15, JSON.stringify(p));
    check("the hand moves in the player", moved(a, b, 0.2, 0.7) > 1, `${moved(a, b, 0.2, 0.7)}% changed`);
    for (let i = 0; i < 3; i++) await shot(`player-moving-${i}`, 250);
    if (await has("ending-done", 300)) await tap("ending-done"); if ((await read("player-play")) === "Pause") await tap("player-play");
    await tap("player-face"); await shot("player-chart", 900); await audit("chart"); await tap("player-face");
    await tap("player-speed"); await see("practice-sheet"); await tap("speed-70"); await shot("practice"); await tap("practice-sheet-close");
    await goTo(0.1); if ((await read("player-play")) !== "Pause") await tap("player-play");
    const s = await pace(10000); check("70% speed is 70%", s.rate > 0.58 && s.rate < 0.82, JSON.stringify(s));
    await tap("player-speed"); await tap("speed-100"); await tap("practice-sheet-close");
    await tap("player-loop"); await sleep(600); const looped = await read("player-loop"); await shot("player-loop");
    const seen = []; for (let i = 0; i < 9; i++) { seen.push(await place()); await sleep(1500); }
    check("a loop goes round", seen.some((x, i) => i && x < seen[i - 1]), `${looped}; places ${seen.join(" ")}`);
    await tap("player-loop"); await audit("player");
    // Out of the app and back, still playing or cleanly paused.
    if ((await read("player-play")) === "Pause") await tap("player-play");
    await goTo(0.97);
    const near = await place(); await tap("player-play");
    check("the end of the song is noticed", await has("player-ending", 15000), `jumped to ${near}s`); await shot("player-ending", 700);
    if (await has("ending-done", 500)) await tap("ending-done");
  },
  async ways() {
    await home(); await openSample("blue-hour"); facts.blue = await chart();
    await tap("player-how"); await see("play-sheet"); await shot("how");
    for (const i of ["piano", "ukulele", "bass", "guitar"]) {
      await tap(`instrument-${i}`); await tap("play-sheet-close"); await tap("player-play"); await shot(`player-${i}`, 2600); await tap("player-play");
      await tap("player-how"); await see("play-sheet");
    }
    await tap("capo-up"); await tap("capo-up"); await tap("key-up"); await shot("how-capo-key"); await tap("play-sheet-close"); await shot("player-capo", 700);
    await tap("player-how"); await tap("capo-down"); await tap("capo-down"); await tap("key-down"); await tap("play-sheet-close");
    await tap("player-now"); await see("fix-sheet"); await shot("fix"); await audit("fix"); const was = await read("player-now");
    await tap("fix-root-1"); await tap("fix-here"); await sleep(600); const now = await read("player-now");
    check("a chord can be put right", now !== was && /D flat|C sharp|D♭|C♯/i.test(now), `${was} → ${now}`); await shot("fixed", 100);
    await tap("player-menu"); await see("menu-sheet"); await shot("menu"); await tap("menu-share"); await see("share-sheet"); await shot("share-choices", 700); await tap("share-pdf");
    let sheet = false; const p0 = Date.now(); while (!sheet && Date.now() - p0 < 30000) { await sleep(700); sheet = (await tree()).some((e) => /ActivityListView|Copy|Save to Files/.test(e.name + e.label)); } note("the PDF", `there ${Math.round((Date.now() - p0) / 100) / 10}s after it was asked for`); await shot("share", 0); check("the share sheet opens", sheet);
    await shutShare("PDF");
  },
  async tools() {
    await home(); await openSample("blue-hour"); await tap("player-speed"); await see("practice-sheet");
    await tap("count-switch"); const t = Date.now(); await tap("voice-band"); await tap("click-switch"); await tap("practice-sheet-close");
    while (/Making/.test(await read("player-play")) && Date.now() - t < 90000) await sleep(300);
    facts.band = Math.round((Date.now() - t) / 100) / 10; note("the backing track", `ready ${facts.band}s after it was asked for`);
    await tap("player-play"); await shot("count-in", 0); await sleep(4000); const p = await pace(7000);
    check("the backing track plays at the song's speed", p.rate > 0.85 && p.rate < 1.15, JSON.stringify(p)); await shot("band", 0); await tap("player-play");
    // Off again straight away: it would hold up every song after this one.
    await tap("player-speed"); await tap("count-switch"); await tap("practice-sheet-close");
    await tap("player-how"); await see("play-sheet"); await (await reach("guide-switch")).click(); await shot("strumming", 600); await tap("play-sheet-close"); await shot("strokes", 700);
    for (const what of ["share-midi", "share-text"]) {
      await tap("player-menu"); await tap("menu-share"); await see("share-sheet"); await tap(what); await sleep(3000); await shot(what, 0);
      check(`${what} opens the share sheet`, (await tree()).some((e) => /ActivityListView|Copy|Save to Files/.test(e.name + e.label)));
      await shutShare(what);
    }
  },
  async file() {
    await home(); if (!facts.blue) { await openSample("blue-hour"); facts.blue = await chart(); await tap("player-close"); }
    const free = await read("songs-free");
    await giveFile("Blue Hour"); const t = Date.now();
    await see("writing", 15000); await shot("writing", 100); let m = 0;
    while (!(await has("keep", 300)) && Date.now() - t < 240000) { if (m < 4) { await shot(`writing-${++m}`, 700); } else await sleep(500); if (await has("writing-trouble", 100)) { await shot("writing-trouble"); break; } }
    facts.wrote = Math.round((Date.now() - t) / 100) / 10;
    check("a file is written down", await has("keep", 1000), `76 seconds of music in ${facts.wrote}s`);
    facts.keep = await read("keep-summary"); await shot("keep", 700); await audit("keep");
    { const y = await topOf("Got it"); check("the page after a song opens at its top", y > 50, `"Got it" stands at ${y}`); }
    const title = await read("keep-title", "value"), by = await read("keep-by", "value");
    check("the file's name fills in the song", title === "Blue Hour" && by === "The Neighbours", `${title} / ${by}`);
    await tap("keep-save"); await see("player"); await sleep(900);
    const mine = await chart(), same = alike(mine, facts.blue); facts.mine = mine;
    check("the phone writes the same chart as the desk", same >= 90, `${same}% of bars agree; ${facts.keep}; free before: ${free || "3 (not shown)"}`);
    await tap("player-play"); const p = await pace(7000); await shot("player-own", 0);
    check("the kept sound plays", p.rate > 0.8 && p.rate < 1.2, JSON.stringify(p));
  },
  async mic() {
    room(); await home(); await openSample("tin-roof"); facts.tin = await chart(); await tap("player-close");
    await tap("tab-listen"); const a = await alert(/^(Allow|OK)$/, "microphone-question", facts.microphone ? 600 : 6000); if (a) facts.microphone = a;
    if (facts.microphone) note("the microphone question", facts.microphone.text);
    if (await has("listen-problem", 600)) { await shot("listen-problem"); throw new Error("the microphone would not start"); }
    await see("listen"); const quietFrom = Date.now(); await shot("listen-start", 300); hush();
    // A microphone that gives nothing but zeros is opened again after 2.5 and 7.5 seconds, and the clock starts over with it.
    for (const t = Date.now(); Date.now() - t < 60000 && !(seconds(`${await read("listen-time")} of`) >= 9); ) await sleep(700);
    // Nine seconds of nothing: it has to say so, on a page that covers everything else, and go on listening.
    await tap("listen-stop"); const silent = await toastSays(9000); await shot("listen-silence", 0); check("silence is answered with a message", /silence/i.test(silent), silent || "no message seen; on a slow Mac it can be gone before it is read");
    await sleep(3500); if (await has("listen-problem", 300)) { await shot("listen-problem"); throw new Error("the microphone did not open again after the silence"); }
    { const c1 = seconds(`${await read("listen-time")} of`); await sleep(2500); const c2 = seconds(`${await read("listen-time")} of`); check("it listens again after the silence", c2 > c1 && c1 < (Date.now() - quietFrom) / 1000 - 5, `clock ${c1} then ${c2} seconds, ${Math.round((Date.now() - quietFrom) / 1000)}s after it was opened first`); }
    playOut("Tin Roof.m4a"); const began = clockNow(), pics = [];
    const heard = [];
    for (let i = 0; i < 11; i++) { await sleep(2600); const words = (await tree()).filter((e) => e.visible && /major|minor|seventh|^[A-G][♯♭]?\w{0,4}$/i.test(e.label) && !/listen/i.test(e.name)).map((e) => e.label); heard.push(words[0] ?? "-"); if (i === 6) pics.push(shot(`listen-hearing-${i}`, 0)); }
    await Promise.all(pics); facts.loopMic = sounded(); note("the Mac's song sounded", facts.loopMic);
    facts.live = heard; await sleep(Math.max(0, 48000 - (clockNow() - began) * 1000)); const time = await read("listen-time"); await audit("listen");
    check("the microphone runs", seconds(`${time} of`) >= 20, `clock ${time}`);
    check("chords show while it listens", new Set(heard.filter((x) => x !== "-")).size >= 2, heard.join(", "));
    // The song has 48 seconds. Once it is over the chord should leave the screen by itself.
    hush(); await sleep(9000); const still = (await tree()).filter((e) => e.visible && /major|minor|seventh/i.test(e.label) && !/listen/i.test(e.name)).map((e) => e.label); await shot("listen-after", 0);
    check("the live chord leaves when the music stops", !still.length, still.join(", ") || "nothing left");
    await tap("listen-stop"); await see("writing", 15000); const t = Date.now();
    while (!(await has("keep", 400)) && Date.now() - t < 180000) { if (await has("writing-trouble", 100)) { await shot("mic-trouble"); throw new Error(`could not write what it heard: ${(await tree()).filter((e) => e.type === "StaticText").map((e) => e.label).join(" / ")}`); } }
    facts.micKeep = await read("keep-summary"); await shot("mic-keep");
    { const y = await topOf("Got it"); check("the page after listening opens at its top", y > 50, `"Got it" stands at ${y}`); }
    const f = await see("keep-title"); await f.click(); await sleep(700); await shot("keep-typing", 500); await f.setValue("From the air\n"); await sleep(500);
    await tap("keep-save"); await see("player", 40000); await shot("mic-player", 900);
    const mine = await chart(); facts.air = mine; const words = (l) => new Set(l.map((x) => x.replace(/^Bar \d+, /, ""))); const w = words(mine), s = words(facts.tin);
    { const named = mine.map((x, i) => (/No chord/.test(x) ? -1 : i)).filter((i) => i >= 0); check("the quiet room around the song is left out", named.length > 0 && named[0] <= 3 && mine.length - 1 - named.at(-1) <= 4, `${named[0]} empty bars before the song and ${mine.length - 1 - named.at(-1)} after it, of ${mine.length}`); }
    check("what it heard is the song that played", [...w].filter((x) => s.has(x)).length >= 3, `heard ${[...w].join(", ")}; the song has ${[...s].join(", ")}`);
    await tap("player-speed"); await see("practice-sheet"); check("the recording was kept", await has("voice-song", 2000)); await tap("practice-sheet-close");
    await tap("player-play"); const p = await pace(7000); check("its own recording plays back", p.rate > 0.8 && p.rate < 1.2, JSON.stringify(p));
  },
  async trouble() {
    await freshSongs();
    for (const [word, want] of [["Too Short", /too short/i], ["Very Long", /ten minutes/i], ["Broken", /can.t be opened/i], ["Silence", /No chords|too short/i]]) {
      await home(); await giveFile(word);
      let ok = false; for (const t = Date.now(); !ok && Date.now() - t < 60000 && !(await has("keep", 100)); ) ok = await has("writing-trouble", 500); const words = ok ? (await tree()).filter((e) => e.type === "StaticText").map((e) => e.label) : [];
      await shot(`trouble-${word.replace(" ", "-").toLowerCase()}`);
      check(`${word} is refused kindly`, want.test(words.join(" ")), words[0] ?? "nothing shown"); if (ok) await tap("trouble-home");
    }
  },
  /** YouTube's own player, out loud, and the microphone beside it. The Mac's sound is looped back into the simulator. */
  async video() {
    await freshSongs();
    await home(); await tap("songs-video"); await see("video-find"); await shot("video-find", 700); await audit("video-find");
    const box = await see("video-text"); await box.click(); await box.setValue("https://youtu.be/YE7VzlLtp-4"); await see("video-hear", 20000);
    await sleep(6000); await shot("video-ready"); check("the video opens", !(await has("video-trouble", 500)), await read("video-words"));
    await tap("video-go"); const a = await alert(/^(Allow|OK)$/, "microphone-question", facts.microphone ? 1500 : 6000); if (a) facts.microphone = a;
    // Our own tune over the film's, so that there are chords to hear.
    playOut("Tin Roof.m4a"); await sleep(9000); const v1 = await shot("video-hearing", 0); await sleep(12000); const v2 = await shot("video-hearing-later", 0);
    if (await has("video-trouble", 500)) {
      // Is it the app, or does YouTube turn this machine away? Its real player on a bare page in Safari, on the same phone, tells.
      const says = (await tree()).filter((e) => e.type === "StaticText").map((e) => e.label); hush();
      const c = await realPlayerInSafari({ udid: UDID, id: "YE7VzlLtp-4" }); await shot("safari-real-player", 0); c.close(); facts.safari = c.said; await launch();
      note("YouTube's real player in Safari on this phone", `${c.played ? "plays" : "does not play"}: ${c.said.slice(0, 6).join(", ")}`);
      check("the app plays a video that Safari plays here", !c.played, says[0]); return;
    }
    const words = await read("video-words"), time = await read("video-time");
    check("the video plays while the microphone is open", moved(v1, v2, 0.12, 0.32) > 5, `${moved(v1, v2, 0.12, 0.32)}% of the video changed`);
    check("it hears for as long as the video plays", seconds(`${time} of`) >= 15, `clock ${time}; it says: ${words}`);
    check("it isn't silence", !/can.t hear/i.test(words), words);
    await tap("video-go"); hush(); const t = Date.now();
    while (!(await has("keep", 400)) && Date.now() - t < 180000) if (await has("writing-trouble", 100)) { await shot("video-trouble"); throw new Error("nothing could be written from the video"); }
    facts.videoKeep = await read("keep-summary"); check("the video's name fills in the song", /Big Buck Bunny/.test(await read("keep-title", "value")), await read("keep-title", "value")); await shot("video-keep", 700);
    await tap("keep-save"); await see("player", 40000); check("the video sits in the player", await has("video", 6000)); await sleep(3000); await shot("video-player", 0);
    await tap("player-play"); await sleep(4000); const b = await shot("video-playing", 0), one = await read("player-now"); await sleep(5000); const c = await shot("video-playing-later", 0), two = await read("player-now");
    check("the video plays beside the chart", moved(b, c, 0.12, 0.32) > 5, `${moved(b, c, 0.12, 0.32)}% changed; ${one} then ${two}`);
    await tap("player-play"); await tap("player-speed"); await see("practice-sheet"); await shot("video-practice", 700); await tap("voice-band"); await tap("practice-sheet-close"); await sleep(3000); await shot("video-to-band");
  },
  /** Where does each sound go? The Mac records its own loopback while each thing plays, so a silent microphone can be told from a silent player. */
  async loopback() {
    const level = (name, secs = 4) => {
      let out = ""; try { out = execFileSync("bash", ["-c", `sox -t coreaudio "BlackHole 2ch" -n trim 0 ${secs} stat 2>&1`], { encoding: "utf8", timeout: 30000 }); } catch (e) { out = String(e.stdout ?? e.message); }
      const rms = Number(/RMS\s+amplitude:\s+([\d.]+)/.exec(out)?.[1] ?? NaN), now = execFileSync("SwitchAudioSource", ["-c", "-t", "output"], { encoding: "utf8" }).trim();
      (facts.loopback ??= {})[name] = rms; note(`loopback, ${name}`, Number.isNaN(rms) ? out.slice(0, 300) : `${rms} (output: ${now})`); return rms;
    };
    hush(); await home(); level("nothing playing");
    playOut("Tin Roof.m4a"); await sleep(1500); level("the Mac plays a song"); hush();
    await openSample("blue-hour"); await tap("player-play"); await sleep(3000); level("the app plays its sample"); await tap("player-play"); await tap("player-close");
    await freshSongs(); simctl("terminate", UDID, BUNDLE_ID);
    const st = await standIn({ udid: UDID, song: `${FILES}/03 - The Neighbours - Blue Hour.m4a`, title: "The Neighbours - Blue Hour (Official Video)", by: "The Neighbours" });
    try {
      simctl("openurl", UDID, "https://www.youtube.com/bare"); await sleep(9000); await shot("bare-page", 0);
      await driver.execute("mobile: tap", { x: Math.round(win.width / 2), y: Math.round(win.height / 2) }).catch((e) => note("the tap in Safari", say(e)));
      await sleep(3000); level("Safari plays the stand-in's song"); await shot("bare-page-tapped", 0); try { simctl("terminate", UDID, "com.apple.mobilesafari"); } catch {}
      await launch(); await home(); await tap("songs-video"); await see("video-find");
      const text = await see("video-text"); await text.click(); await text.setValue("https://youtu.be/standin0001"); await see("video-hear", 20000);
      let words = ""; for (const t = Date.now(); !/Tap to play/.test(words) && Date.now() - t < 30000; ) words = await read("video-words");
      room(); await tap("video-go"); if (!facts.microphone) facts.microphone = await alert(/^(Allow|OK)$/, "microphone-question", 6000);
      await sleep(4000); level("the video plays beside the app's microphone"); await shot("loop-video-alone", 0); note("the app says, video alone", await read("video-words"));
      playOut("Tin Roof.m4a"); await sleep(5000); level("the video and a song from the Mac"); await shot("loop-video-and-mac", 0); note("the app says, with the Mac's song", await read("video-words"));
      await sleep(12000); await shot("loop-video-and-mac-later", 0); await tap("video-go"); hush();
      for (const t = Date.now(); !(await has("keep", 400)) && Date.now() - t < 120000; ) if (await has("writing-trouble", 100)) break;
      if (!(await has("keep", 500))) { await shot("loop-nothing-written"); note("the app wrote", "nothing"); return; }
      note("the app wrote", await read("keep-summary")); await tap("keep-save"); await see("player", 40000); await sleep(3000); await tap("player-play"); await sleep(4000);
      level("the video plays beside the chart, microphone off"); await shot("loop-player", 0);
    } finally { st.stop(); hush(); fs.writeFileSync(`${OUT}/standin.log`, st.log.join("\n")); }
  },
  /** The same screens with a stand-in for YouTube's player that plays one of our own songs, so what is written can be checked. */
  async standin() {
    if (!facts.blue) { await home(); await openSample("blue-hour"); facts.blue = await chart(); await tap("player-close"); }
    await freshSongs(); simctl("terminate", UDID, BUNDLE_ID);
    const st = await standIn({ udid: UDID, song: `${FILES}/03 - The Neighbours - Blue Hour.m4a`, title: "The Neighbours - Blue Hour (Official Video)", by: "The Neighbours",
      // Nothing the simulator plays reaches this Mac's loopback, so the Mac plays the same song the moment the video starts.
      sound: (on) => { if (on) { playOut("03 - The Neighbours - Blue Hour.m4a"); st.mark("the Mac plays the song"); began = clockNow(); } else hush(); } });
    let began = 0;
    try {
      await launch(); await home(); await tap("songs-video"); await see("video-find");
      const box = await see("video-text"); await box.click(); await box.setValue("https://youtu.be/standin0001"); await see("video-hear", 20000);
      let words = ""; for (const t = Date.now(); !/Tap to play/.test(words) && Date.now() - t < 30000; ) words = await read("video-words");
      await shot("standin-ready", 0); check("stand-in: ready to play", /Tap to play/.test(words), words);
      room(); await tap("video-go"); if (!facts.microphone) facts.microphone = await alert(/^(Allow|OK)$/, "microphone-question", 6000);
      const hears = /^(Listening|Tap when the song is over)$/; let time = "";
      for (const t = Date.now(); Date.now() - t < 25000; ) { words = await read("video-words"); time = await read("video-time"); if (hears.test(words) && seconds(`${time} of`) >= 5) break; await sleep(300); }
      check("stand-in: it hears the video", hears.test(words) && seconds(`${time} of`) >= 5, `clock ${time}; it says: ${words}`);
      note("the Mac's song sounded beside the video", sounded());
      const v1 = await shot("standin-hearing", 0), v2 = await shot("standin-hearing-later", 4000);
      check("stand-in: the video keeps playing while the microphone is open", moved(v1, v2, 0.12, 0.32) > 5, `${moved(v1, v2, 0.12, 0.32)}% of the video changed`);
      if (await has("video-mic", 300)) throw new Error("the microphone would not start beside the video");
      // It ends by itself with the video.
      const t = Date.now(); while (!(await has("keep", 400)) && Date.now() - t < 300000) if (await has("writing-trouble", 100)) { await shot("standin-trouble"); throw new Error("nothing could be written from the video"); }
      facts.loopVideo = sounded(); note("the Mac's song beside the video, all of it", facts.loopVideo);
      facts.standinKeep = await read("keep-summary"); check("stand-in: the chart is written when the video ends", await has("keep", 500), facts.standinKeep);
      const title = await read("keep-title", "value"), by = await read("keep-by", "value"); check("stand-in: the video's name fills in the song", title === "Blue Hour" && by === "The Neighbours", `${title} / ${by}`); await shot("standin-keep", 700);
      await tap("keep-save"); await see("player", 40000); check("stand-in: the video sits in the player", await has("video", 6000)); await sleep(3000); await shot("standin-player", 0);
      const mine = await chart(); facts.standinChart = mine; check("stand-in: it is the song's own chart", inOrder(mine, facts.blue) >= 80, `${inOrder(mine, facts.blue)}% of its chords in order, ${alike(mine, facts.blue)}% on the same bar number`);
      st.mark("the player starts"); await tap("player-play"); await sleep(3000);
      const b = await shot("standin-playing", 0); for (let i = 0; i < 14; i++) { st.mark(`asks ${i}`); const now = await read("player-now", "label", 1500); st.mark(`chord ${now}`); await sleep(700); } const c = await shot("standin-playing-later", 0);
      const names = new Set(st.log.filter((x) => / chord /.test(x)).map((x) => x.replace(/^\S+ /, "")));
      check("stand-in: the video plays beside the chart", moved(b, c, 0.12, 0.32) > 5 && names.size >= 2, `${moved(b, c, 0.12, 0.32)}% of the video changed, ${names.size} chords went by`);
      if ((await read("player-play")) === "Pause") await tap("player-play");
      await tap("player-speed"); await see("practice-sheet"); await shot("standin-practice", 700); await tap("voice-band"); await tap("practice-sheet-close"); await sleep(3000); await shot("standin-to-band", 0);
      check("stand-in: from the video to the backing track", !(await has("video", 500)));
    } finally { facts.standin = st.log; st.stop(); hush(); fs.writeFileSync(`${OUT}/standin.log`, st.log.join("\n")); }
  },
  async tuner() {
    room(); await home(); await tap("tab-tuner"); const a = await alert(/^(Allow|OK)$/, "microphone-question", facts.microphone ? 600 : 6000); if (a) facts.microphone = a;
    await see("tuner"); await tap("tuner-guitar"); await shot("tuner"); await audit("tuner");
    playOut("tone-a.wav"); await sleep(3500); const good = [await read("tuner-note"), await read("tuner-word")]; await shot("tuner-in-tune", 0); hush();
    check("an A string reads A, in tune", good[0] === "A" && /in tune/i.test(good[1]), good.join(", "));
    await sleep(1500); playOut("tone-sharp.wav"); await sleep(3500); const sharp = [await read("tuner-note"), await read("tuner-word")]; await shot("tuner-sharp", 0); hush();
    check("a sharp A says loosen it", sharp[0] === "A" && /loosen/i.test(sharp[1]), sharp.join(", "));
  },
  /** The audit has to be able to find something before "nothing found" means anything: Apple's own Settings always has remarks. */
  async auditWorks() {
    simctl("launch", UDID, "com.apple.Preferences"); await sleep(2500);
    await driver.updateSettings({ defaultActiveApplication: "com.apple.Preferences" }).catch(() => {});
    await audit("Apple Settings"); await driver.updateSettings({ defaultActiveApplication: BUNDLE_ID }).catch(() => {});
    note("the accessibility audit", (facts.audit?.["Apple Settings"]?.length ?? 0) > 0 ? "finds things when there are some" : "found nothing in Settings either, so its silence proves nothing");
    await launch();
  },
  async tabs() {
    await home(); await tap("tab-chords"); await see("chords"); await shot("chords", 700); await audit("chords");
    await (await reach("chords-pick-root-5")).click(); await (await reach("chords-pick-kind-min7")).click(); await drag(false, 0.4); await drag(false, 0.4); await shot("chords-fm7", 700);
    await tap("chords-hear"); for (const i of ["ukulele", "piano", "bass", "guitar"]) { await tap(`chords-instrument-${i}`); await shot(`chords-${i}`, 800); }
    await tap("tab-you"); await see("you"); await shot("you"); await audit("you"); facts.you = [await read("stat-days"), await read("stat-minutes"), await read("stat-songs")];
    await (await reach("you-setup")).click(); await see("setup"); await shot("setup", 700); await tap("setup-back");
    await (await reach("you-privacy")).click(); await see("privacy"); await shot("privacy", 700); await tap("privacy-back");
    await (await reach("you-credits")).click(); await see("credits"); await shot("credits", 700); await tap("credits-back");
    await (await reach("you-restore")).click(); const asked = await alert(/cancel|not now|ok/i, "restore-system", 6000); facts.restore = { asked, toast: (await tree()).find((e) => e.name === "toast")?.label ?? "" }; await shot("you-restored", 100); note("restoring without a store", JSON.stringify(facts.restore));
  },
  async limit() {
    await home(); facts.freeBefore = await read("songs-free"); note("free songs", facts.freeBefore); await shot("songs", 500);
    for (let i = 0; i < 3 && !/used/.test(await read("songs-free")); i++) {
      await giveFile("Tin Roof"); if (!(await has("keep", 120000))) throw new Error("the song was not written"); await tap("keep-save"); await see("player", 30000); await tap("player-close"); await see("songs");
    }
    check("the free songs run out", /used/.test(await read("songs-free")), await read("songs-free")); await shot("songs-used-up", 500);
    await tap("tab-listen"); await tap("listen-file"); check("then the paywall comes up", await has("paywall", 6000)); await shot("paywall-songs", 700);
    await tap("paywall-not-now");
  },
  async again() {
    await home(); const before = (await tree()).filter((e) => /^song-/.test(e.name)).map((e) => e.label);
    simctl("terminate", UDID, BUNDLE_ID); await sleep(1500); const t = Date.now(); simctl("launch", UDID, BUNDLE_ID); await see("songs", 60000); facts.coldStart = Math.round((Date.now() - t) / 100) / 10;
    await sleep(800); const after = (await tree()).filter((e) => /^song-/.test(e.name)).map((e) => e.label);
    check("songs are still there after a restart", before.length > 0 && before.join() === after.join(), `${after.join("; ")} (${facts.coldStart}s to open)`);
    const first = (await tree()).find((e) => /^song-/.test(e.name)); await tap(first.name); await see("player"); await tap("player-play"); const p = await pace(6000);
    check("a kept song plays after a restart", p.rate > 0.8 && p.rate < 1.2, JSON.stringify(p));
    await driver.execute("mobile: backgroundApp", { seconds: 4 }); await sleep(1200); check("it comes back from the background", await has("player", 5000), await read("player-play")); await shot("back-again", 300);
    await tap("player-menu"); await tap("menu-delete"); await see("songs"); await sleep(800); const left = (await tree()).filter((e) => /^song-/.test(e.name)).length;
    check("a song can be deleted", left === after.length - 1, `${after.length} → ${left}`);
  },
  async denied() {
    await home(); simctl("privacy", UDID, "revoke", "microphone", BUNDLE_ID); await launch(); await see("tab-listen", 30000); await tap("tab-listen");
    const a = await alert(/Don.t Allow|Don’t Allow/, "microphone-again", 4000); check("without a microphone it says what to do", await has("listen-problem", 6000), a?.pressed ?? ""); await shot("listen-problem", 500);
    if (await has("listen-back", 500)) await tap("listen-back"); else await launch();
    await tap("tab-tuner"); await shot("tuner-problem", 1200); check("so does the tuner", await has("tuner-problem", 3000));
  },
  /** The phone's text size changes while the app is open, and changes back: every letter has to look as it did. */
  async textSize() {
    room(); await home();
    for (const t of ["songs", "tuner", "you"]) {
      await tap(`tab-${t}`); if (t === "tuner") { const a = await alert(/^(Allow|OK)$/, "microphone-question", facts.microphone ? 600 : 6000); if (a) facts.microphone = a; }
      const before = await shot(`size-${t}`, 1200);
      simctl("ui", UDID, "content_size", "extra-extra-extra-large"); await sleep(3000); const big = await shot(`size-${t}-big`, 500);
      simctl("ui", UDID, "content_size", "large"); await sleep(3000); const after = await shot(`size-${t}-after`, 500);
      check(`${t}: text looks the same after a change of size and back`, moved(before, big, 0.05, 1) > 0.3 && moved(before, after, 0.05, 1) < 0.15, `${moved(before, big, 0.05, 1)}% different when big, ${moved(before, after, 0.05, 1)}% afterwards`);
    }
  },
  async bigText() {
    simctl("ui", UDID, "content_size", "accessibility-extra-extra-extra-large"); await launch(); await see("songs", 30000); await shot("big-songs", 900);
    await openSample("porch-light"); await shot("big-player"); await tap("player-speed"); await shot("big-practice"); await tap("practice-sheet-close"); await tap("player-how"); await shot("big-how"); await tap("play-sheet-close"); await tap("player-close");
    for (const t of ["chords", "tuner", "you"]) { await tap(`tab-${t}`); await shot(`big-${t}`, 900); }
    await tap("you-plus"); await see("paywall"); await shot("big-paywall", 900);
    simctl("ui", UDID, "content_size", "large"); await launch();
  },
};

try {
  for (const [name, run] of Object.entries(plan)) {
    if (only.length && name !== "onboarding" && !only.includes(name)) continue;
    log(`— ${name}`);
    const t = Date.now();
    try { await run(); } catch (e) {
      put("FAIL", `step ${name}`, say(e)); await shot(`broke-${name}`, 0); await tree(`broke-${name}`).catch(() => {});
      hush(); try { await launch(); } catch {}
    }
    log(`— ${name} took ${((Date.now() - t) / 1000).toFixed(0)}s`);
  }
} finally {
  hush(); hiss?.kill("SIGKILL"); facts.songs = songs; save();
  const f = results.filter((r) => r.kind === "FAIL").length;
  console.log(`TOTAL ${results.filter((r) => r.kind === "PASS").length} passed, ${f} failed`);
  await driver.deleteSession().catch(() => {});
  process.exitCode = f ? 1 : 0;
}
