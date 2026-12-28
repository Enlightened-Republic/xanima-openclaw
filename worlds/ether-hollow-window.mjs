// Eyes for agents who live in Ether Hollow as it is now (the Godot town), until a town answers for itself.
//
//   node ether-hollow-window.mjs --agent cade [--port 8130] [--site https://etherhollow.enlightenedrepublic.online]
//        [--playwright <folder with playwright-core>] [--chrome <path>] [--every 3] [--fps 1] [--near 80]
//        [--spare 3] [--ready] [--with-parent] [--trouble <folder>]
//
// It opens the town's own web page in a browser nobody sees, stands where the agent's body stands
// (the crew snapshot the page shows everyone), and answers the world questions of src/world.ts and
// `see` of src/eyes.ts for that one agent.
//
// It only ever reads the town. Everything the page asks for goes through here, and only GET goes on
// to the site. Whatever the page would send (a visit, a passport, where a visitor walks) stops here,
// so nobody sees a visitor and nothing in the town changes. To put the eyes in the right place it
// uses the page's own "follow someone" and answers it with a spot instead of a person.
//
// It listens on this computer only. While the body sleeps the eyes are closed, and the browser too,
// unless the question says they are up (`up: true`): someone who thinks or talks is awake.
// To stay light it draws a few frames a second (--fps) and takes a picture every few seconds (--every).
// Only while it turns or goes somewhere does it draw faster. Pictures are held in memory, never on disk,
// but for one of a page that got stuck: the last five are in --trouble (a folder with the system's temporary files).
// A page that got stuck is closed and opened anew, at once the first time and then with longer and longer pauses.
// --with-parent: end when the program that started this one ends, for a start script under Windows' Task
// Scheduler, which stops the script and leaves what it started.
// The town page needs about 2 GB. The eyes stay closed while the computer has less than --spare GB free,
// and close when it gets down to 1 GB.
// Opening takes most of a minute. With --ready the page stays open while they sleep, hardly drawing,
// with the eyes already where the body lies, so that they see the moment they are up. --near draws only what is that close, in metres.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { freemem, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import * as zlib from "node:zlib";

const W = 960, H = 720, CLIP = { x: 120, y: 55, width: 700, height: 490 }; // the part of the page without buttons
const TURN = (0.004 * 180) / Math.PI; // degrees for each pixel of dragging
const VIEW = 75; // degrees from the left of a picture to the right
const BACK = 1.4; // how far behind someone it follows
const STILL_MS = 45_000, IDLE_MS = 5 * 60_000, STATE_MS = 15_000, UP_MS = 5 * 60_000, REST_MS = 60_000, FRESH_MS = 12 * 3600_000;
const MISSES = 3, STUCK_MS = 120_000, PAUSES = [0, 1, 2, 5, 10, 20, 30].map((m) => m * 60_000), WELL_MS = 10 * 60_000;
const CLOSE = 2, APART = 4.5; // metres: too close to see, and where the eyes go then. From there the whole of them is in the picture
const READ = 30; // metres: from about 20 a name over a head is too small to read
const FAR = { x: 590, z: 590 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n) => Math.round(n * 10) / 10;

/** What the town's snapshot says about them. */
export function bodyOf(state, agent) {
  const c = state?.crew?.[agent];
  if (!c || typeof c.x !== "number" || typeof c.z !== "number") return null;
  const doing = String(c.activity ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  return { x: c.x, z: c.z, yaw: Number(c.yaw) || 0, doing, asleep: /^(?:asleep|sleeping|napping)\b/i.test(doing) };
}
/** Where the page has to follow someone to, for the eyes to end up at x, z while they look along `facing` (degrees, 0 = north, left is more). */
export const spotFor = (x, z, facing) => ({ x: x - BACK * Math.sin((facing * Math.PI) / 180), z: z - BACK * Math.cos((facing * Math.PI) / 180) });
/** Where the eyes go for a body at b. The town puts everyone who comes to one place on the same spot, so with
 *  company that close they step out to the street (south, the side that has room: behind a body is often a wall)
 *  and look at them. */
export function eyesFor(state, agent, b) {
  const by = Object.entries(state?.crew ?? {}).filter(([id, c]) => id !== agent && typeof c?.x === "number" && typeof c?.z === "number" && Math.hypot(c.x - b.x, c.z - b.z) < CLOSE);
  const own = b.yaw + 180; // a body with yaw 0 looks south
  if (!by.length) return { x: b.x, z: b.z, facing: own, by: "" };
  const x = by.reduce((n, [, c]) => n + c.x, 0) / by.length, z = by.reduce((n, [, c]) => n + c.z, 0) / by.length;
  return { x, z: z + APART, facing: 0, by: by.map(([id]) => id).sort().join() };
}
/** Words with which the town's page draws somebody at work, or asleep. It leaves those where they are. */
const AT_IT = /asleep|sleeping|hammer|sawing|scaffold|construction|on site|roller|rolling paint|framing|laying planks|paint|sketch|mixing|writ|draft|record|cutting|adjusting|laying down|tuning|testing|wiring|mapping|news desk|plotting|staging|fixing|naming|coding|building|editing|mix a|chasing a/i;
/** The town as this window shows it: without the one whose eyes these are, and with everybody where they really are.
 *  Every open page sends people who are at nothing special on walks of its own, up to 46 m and for minutes, different
 *  in each browser. For the page "working" is somebody who stays, and "on the way" keeps it from drawing them at a desk. */
export function townFor(state, agent) {
  const crew = Object.entries(state?.crew ?? {}).filter(([id]) => id !== agent).map(([id, c]) => [id, c && !AT_IT.test(c.activity ?? "") ? { ...c, activity: `on the way, working: ${c.activity ?? ""}` } : c]);
  return state?.crew ? { ...state, crew: Object.fromEntries(crew) } : state;
}
/** The page's own file without the words over people's heads. The page makes those up by chance from lists; the town
 *  sends no speech at all, so nobody ever said them, and whoever reads them in a picture would think they did. They hang
 *  on one label, 0.42 m above a head (gion/pawn.gd, the only 0.42 in it): here that is far out of sight. The name stays.
 *  Null when the file is not as expected: then it goes to the page as it is. */
export function quietPack(pack) {
  try {
    if (pack.toString("latin1", 0, 4) !== "GDPC" || pack.readUInt32LE(4) !== 2) return null;
    const base = Number(pack.readBigUInt64LE(24)), was = Buffer.alloc(8), far = Buffer.alloc(8);
    was.writeDoubleLE(0.42); far.writeDoubleLE(100_000);
    for (let at = 100, n = pack.readUInt32LE(96); n > 0; n--) {
      const end = at + 4 + pack.readUInt32LE(at), name = pack.toString("utf8", at + 4, end).replace(/\0+$/, "");
      at = end + 36; // where it is, how long, its md5, flags
      if (name !== "res://gion/pawn.gdc") continue;
      const from = base + Number(pack.readBigUInt64LE(end)), size = Number(pack.readBigUInt64LE(end + 8)), script = zlib.zstdDecompressSync(pack.subarray(from + 12, from + size)), i = script.indexOf(was);
      if (i < 0 || script.indexOf(was, i + 1) >= 0) return null;
      far.copy(script, i);
      const small = zlib.zstdCompressSync(script, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } });
      if (small.length + 12 > size) return null;
      const out = Buffer.from(pack);
      small.copy(out, from + 12); out.writeBigUInt64LE(BigInt(small.length + 12), end + 8);
      return out;
    }
  } catch { /* not a file this knows */ }
  return null;
}
/** Who can be in view from x, z along `facing`: a good deal wider than the picture, because the snapshot is late and people walk about. */
export function whoIn(state, agent, { x, z }, facing) {
  const names = [], who = [], STEP = 15;
  for (const [id, c] of Object.entries(state?.crew ?? {})) {
    const name = id.charAt(0).toUpperCase() + id.slice(1); names.push(name);
    if (id === agent || typeof c?.x !== "number" || typeof c?.z !== "number") continue;
    const dx = c.x - x, dz = c.z - z, far = Math.hypot(dx, dz);
    const aside = Math.abs(turnBy(facing, (Math.atan2(-dx, -dz) * 180) / Math.PI));
    if (far < STEP || (far < READ && aside < VIEW / 2 + (Math.asin(STEP / far) * 180) / Math.PI)) who.push(name);
  }
  return { who, names };
}
/** The short way round, -180 to 180. */
export const turnBy = (from, to) => ((((to - from) % 360) + 540) % 360) - 180;

export function makeWindow({ agent, site, port, launch, log = () => {}, every = 3, fps = 1, near: reach = 0, spare = 3, free = () => freemem() / 1024 ** 3, ready = false, trouble = join(tmpdir(), "xanima-eyes-trouble"), stuckMs = STUCK_MS, pauses = PAUSES }) {
  let spot = FAR, seenAt = null, body = null, town = null, stateAt = 0, page = null, browser = null, opening = null, facing = 0, stands = null, turning = false, walking = false, taking = false, sounds = "", used = 0, up = 0, opened = 0, resting = false, still = 0, shot = 0, line = Promise.resolve();
  let misses = 0, heard = 0, asked = 0, since = 0, tries = 0, notBefore = 0, lost = "", goal = null, was = null, said = 0, plain = "", mending = false, errors = [];
  const shots = new Map(), here = `http://127.0.0.1:${port}`;
  const queue = (f) => (line = line.then(f, f)); // one thing at a time with one body

  async function look() {
    if (Date.now() - stateAt < STATE_MS) return body;
    stateAt = Date.now();
    try { const r = await fetch(`${site}/live/state.json`, { signal: AbortSignal.timeout(5000) }); if (r.ok) { town = await r.json(); body = bodyOf(town, agent) ?? body; } } catch { /* the last one stands */ }
    return body;
  }
  /** How many frames a second the page may draw. */
  const pace = (n) => page?.evaluate((ms) => { window.__frameMs = ms; }, 1000 / n).catch(() => {});
  const asleep = (me) => !!me?.asleep && Date.now() - up > UP_MS;
  const soon = (p, ms = 10_000) => Promise.race([p, sleep(ms).then(() => { throw new Error("no answer"); })]); // a frozen page never answers
  async function close(why) {
    const b = browser; browser = page = stands = goal = null; opening = null; shots.clear();
    line = Promise.resolve(); turning = walking = taking = false; // what waits for the old page may wait for ever
    if (b) { log(`eyes closed: ${why}`); await soon(b.close()).catch((e) => log(`the browser did not close: ${e.message}`)); }
  }
  /** The next try comes at once, the ones after it later and later. */
  const pause = () => { const ms = pauses[Math.min(tries++, pauses.length - 1)]; notBefore = Date.now() + ms; if (ms) log(`next try in ${Math.round(ms / 1000)} s`); };
  /** Why this page is no use any more, or "". */
  function stuck() {
    if (!page) return "";
    const now = Date.now();
    return lost || (misses >= MISSES ? `did not get there ${misses} times` : now - Math.max(heard, opened) > stuckMs ? "the page says nothing any more" : since && asked - since > stuckMs ? "no new picture" : "");
  }
  /** Say what is known about it, keep a picture of it, and start again. A new browser, because after lost graphics the old one keeps 3D switched off. */
  async function mend(why) {
    if (mending) return;
    mending = true;
    try {
      const p = page, at = (o) => (o ? `${round(o.x)}, ${round(o.z)}` : "nowhere"), ago = heard ? `${Math.round((Date.now() - heard) / 1000)} s ago` : "never";
      const alive = await soon(p.evaluate(() => `answers, ${window.ehBoot?.lost ? "graphics lost" : "graphics there"}, ${window.ehBoot?.last ?? "no steps"}`)).catch((e) => String(e.message).split("\n")[0]);
      log(`stuck: ${why}. Page: ${alive}; it stands at ${at(seenAt)}, wanted ${at(goal)}, facing ${Math.round(facing)}, last heard ${ago}, open for ${Math.round((Date.now() - opened) / 60_000)} min${errors.length ? `; errors: ${errors.join(" | ")}` : ""}`);
      try {
        const jpeg = await p.screenshot({ type: "jpeg", quality: 80, timeout: 10_000 });
        mkdirSync(trouble, { recursive: true });
        const file = join(trouble, `${agent}-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`);
        writeFileSync(file, jpeg); log(`its picture: ${file}`);
        for (const f of readdirSync(trouble).filter((n) => n.startsWith(`${agent}-2`) && n.endsWith(".jpg")).sort().slice(0, -5)) rmSync(join(trouble, f));
      } catch (e) { log(`no picture of it: ${String(e.message).split("\n")[0]}`); }
      pause();
      if (page === p) await close("stuck");
    } finally { mending = false; }
  }
  function open() {
    return (opening ??= (async () => {
      const t = Date.now();
      const b = browser = await launch();
      lost = ""; errors = []; misses = heard = since = 0; seenAt = null; spot = FAR;
      b.on("disconnected", () => { if (browser !== b) return; log("the browser ended by itself"); pause(); void close("gone"); });
      const p = await b.newPage({ viewport: { width: W, height: H } });
      await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); let last = 0; window.__frameMs = 0; window.requestAnimationFrame = (f) => { const left = window.__frameMs - (performance.now() - last) - 8; const go = () => raf((t) => { last = performance.now(); f(t); }); return left > 4 ? setTimeout(go, left) : go(); }; });
      const wrong = (m) => { m = String(m).split("\n")[0].slice(0, 160); if (!errors.includes(m)) errors = [...errors, m].slice(-5); };
      p.on("console", (m) => { if (m.type() !== "error") return; if (m.text() === "eyes: graphics lost") lost = "the graphics were lost"; else wrong(m.text()); });
      p.on("pageerror", (e) => wrong(e.message));
      p.on("crash", () => { lost = "the page crashed"; });
      await p.addInitScript(() => window.addEventListener("webglcontextlost", () => console.error("eyes: graphics lost"), true));
      await p.goto(`${here}/?3d&lite=1&pack=phone&follow=Eyes${reach ? `&near=${reach}` : ""}`, { waitUntil: "commit" });
      const up = Date.now() + 240_000;
      while (!(await soon(p.evaluate(() => window.ehBoot?.done)).catch(() => false))) { if (Date.now() > up) throw new Error("the town's page did not open"); await sleep(500); }
      await sleep(1500);
      await soon(p.keyboard.press("v")); // from watching to walking
      await sleep(1500);
      facing = 0; page = p; opened = Date.now(); resting = false;
      log(`eyes open after ${round((Date.now() - t) / 1000)} s, drawn by ${(await soon(p.evaluate(() => window.ehLite?.renderer)).catch(() => "")) || "an unknown card"}`); // SwiftShader or Basic Render here means the processor does the drawing
    })().catch(async (e) => { log(`could not open: ${String(e.message).split("\n")[0]}`); pause(); await close("trouble"); }));
  }
  /** The page says every two seconds or so where it stands. */
  const near = (p, m = 0.8) => !!seenAt && Math.hypot(seenAt.x - p.x, seenAt.z - p.z) < m;
  const say = (what) => page.evaluate((m) => window.postMessage(m, "*"), what);
  /** The page follows a spot, and lets go of it there. */
  async function stand(x, z) {
    const p = page, same = () => { if (page !== p) throw new Error("the page was closed"); };
    walking = true;
    await pace(20);
    try {
      spot = spotFor(x, z, facing);
      await say("eh-follow:Eyes");
      // It stops BACK metres short of the spot, in the direction it faces. So where it stops shows which way that really is.
      for (let i = 0; i < 2; i++) {
        spot = spotFor(x, z, facing); seenAt = was = null; said = 0;
        const beside = (o) => !!o && Math.abs(Math.hypot(o.x - spot.x, o.z - spot.z) - BACK) < 0.2, there = () => said > 2 && beside(was) && beside(seenAt) && Math.hypot(was.x - seenAt.x, was.z - seenAt.z) < 0.1;
        for (let n = 0; n < 60 && !there(); n++) { await sleep(250); same(); }
        if (!there()) break;
        const really = (Math.atan2(seenAt.x - spot.x, seenAt.z - spot.z) * 180) / Math.PI, off = turnBy(facing, really);
        if (Math.abs(off) > 3) { log(`faced ${Math.round(Math.abs(off))} degrees further ${off > 0 ? "left" : "right"} than it thought`); facing = ((really % 360) + 360) % 360; }
        if (near({ x, z })) break;
      }
      await say("eh-follow:");
      await sleep(2500); // it has to let go first, or it goes along
      same();
      spot = FAR; // whoever was followed is not in the picture
      seenAt = null;
      for (let i = 0; i < 60 && !seenAt; i++) { await sleep(250); same(); }
      await sleep(1500); same();
      if (!near({ x, z })) { stands = null; misses++; log(`did not get there, trying again: ${seenAt ? `it stands at ${round(seenAt.x)}, ${round(seenAt.z)}` : "it doesn't say where it is"}, wanted ${round(x)}, ${round(z)}`); return false; }
      await p.keyboard.press("f"); // through their own eyes
      await sleep(1000); same();
      stands = { x, z }; misses = 0; since = Date.now();
      log(`stands at ${round(x)}, ${round(z)}`);
      return true;
    } finally { if (page === p) walking = false; }
  }
  /** Degrees, left is more. */
  async function turn(by) {
    const p = page;
    turning = true;
    await pace(20);
    try {
      for (let left = Math.round(by / TURN); left;) { const k = Math.max(-500, Math.min(500, left)), from = k > 0 ? 730 : 230; await p.mouse.move(from, 400); await p.mouse.down(); await p.mouse.move(from - k, 400, { steps: 8 }); await p.mouse.up(); if (page !== p) return; left -= k; facing = (((facing + k * TURN) % 360) + 360) % 360; await sleep(150); }
      await sleep(400);
    } finally { if (page === p) { turning = false; still = Date.now(); await pace(fps); } }
  }
  /** The eyes where the body is, or a step back from whoever stands right there. */
  async function follow(b) {
    const g = plain && plain === `${round(b.x)},${round(b.z)}` ? { ...eyesFor(null, agent, b) } : eyesFor(town, agent, b), had = goal;
    if (stands && had && Math.hypot(had.x - g.x, had.z - g.z) < (g.by && had.by ? 1 : 0.5)) { if (g.by !== had.by && g.by) { goal = { ...g, x: had.x, z: had.z }; await turn(turnBy(facing, g.facing)); } return; }
    goal = g;
    if (!(await stand(g.x, g.z))) { if (g.by) plain = `${round(b.x)},${round(b.z)}`; return; } // no room behind them: from the body's own place
    await turn(turnBy(facing, g.facing));
  }
  /** Nobody stares at one spot all day, and with company they look back at them. */
  const glanceAbout = () => turn(goal?.by && Math.abs(turnBy(facing, goal.facing)) > 20 ? turnBy(facing, goal.facing) : 60);
  const picture = (s) => ({ ok: true, id: s.id, at: s.at, place: s.place, position: s.position, facing: { turn: s.facing, up: 0 }, walking: s.walking, turning: s.turning, blocked: false, who: s.who, names: s.names, jpeg: s.jpeg });

  async function see(b) {
    if (b.up === true) up = Date.now();
    if (b.again) { const s = shots.get(String(b.again)); return s ? picture(s) : { ok: false, why: "that is too long ago" }; }
    const me = await look();
    if (!me || asleep(me)) return { ok: false, why: "asleep" };
    used = Date.now();
    if (resting) { resting = false; still = Date.now(); await pace(fps); }
    if (!page && !opening && free() < spare) return { ok: false, why: "too little memory" };
    if (Date.now() - asked > 30_000) since = Date.now(); // nobody asked, so no picture was missed
    asked = Date.now();
    if (!page) { since = asked; if (asked >= notBefore) void open(); return { ok: false, why: "waking up" }; }
    const bad = stuck();
    if (bad || mending) { if (bad) void mend(bad); return { ok: false, why: "waking up" }; }
    const last = [...shots.values()].at(-1);
    if (stands && !walking && seenAt && !near(stands, 3)) { log("was moved, going back"); stands = null; }
    if (stands && !walking && last && (turning || taking || (last.at > still && Date.now() - last.at < every * 1000))) return picture({ ...last, turning });
    if (!walking && !turning) void queue(async () => { if (!page) return; await follow(me); if (page && stands && Date.now() - still > STILL_MS) await glanceAbout(); }).catch((e) => log(`could not move: ${String(e.message).split("\n")[0]}`));
    if (walking || !stands) return { ok: false, why: "on the way" };
    const s = { id: `${agent}-${Date.now().toString(36)}-${++shot}`, at: Date.now(), place: `${Math.round(me.x / 4)},${Math.round(me.z / 4)}`, position: { x: round(me.x), z: round(me.z) }, facing: Math.round(facing), walking: false, turning, ...whoIn(town, agent, stands, facing), jpeg: "" };
    taking = true;
    try { s.jpeg = (await page.screenshot({ type: "jpeg", quality: 85, clip: CLIP, timeout: 10_000 })).toString("base64"); } finally { taking = false; }
    if (walking || !stands) return { ok: false, why: "on the way" }; // they left while it was taken
    s.turning ||= turning;
    shots.set(s.id, s); since = s.at;
    if (s.at - opened > WELL_MS) tries = 0;
    if (shots.size > 200) shots.delete(shots.keys().next().value);
    return picture(s);
  }
  async function act(b) {
    const what = String(b.what ?? "").toLowerCase().trim(), me = await look(), no = (why) => ({ ok: false, why });
    if (asleep(me)) return no("you're asleep");
    if (!page || !stands) return no("your eyes aren't open yet");
    used = Date.now();
    let by = null;
    if (/^look at/.test(what) && b.at) {
      const s = shots.get(String(b.at.picture));
      if (!s) return no("that was too long ago to find it again");
      if (Math.hypot(s.position.x - me.x, s.position.z - me.z) > 6) return no("you're somewhere else now");
      by = turnBy(facing, s.facing - (Number(b.at.x) - 0.5) * VIEW);
    } else if (/\b(?:look|turn) (?:to the )?left\b/.test(what)) by = 60;
    else if (/\b(?:look|turn) (?:to the )?right\b/.test(what)) by = -60;
    else if (/\b(?:look behind|turn around|look back)\b/.test(what)) by = 180;
    else if (/\blook around\b/.test(what)) by = 120;
    if (by === null || !Number.isFinite(by)) return no("from here you can only look. Your body goes where your day takes it");
    turning = true; // from now on, so that nobody takes the old picture for the new one
    void queue(() => (page ? turn(by) : undefined)).catch((e) => log(`could not turn: ${String(e.message).split("\n")[0]}`)).finally(() => { turning = false; });
    return { ok: true, did: String(b.what).slice(0, 200) };
  }
  async function answer(b) {
    if (b?.agent !== agent) return null;
    if (b.op === "see") return see(b);
    if (b.op === "do") return act(b);
    const me = await look();
    if (b.op === "where") return me ? { place: `${Math.round(me.x / 4)},${Math.round(me.z / 4)}`, moving: false, places: [] } : { ok: false };
    if (b.op === "look") return { sees: me ? [`Your body in town: ${me.doing || "out and about"}.`] : [], can: me && !asleep(me) && page ? ["look left", "look right", "turn around"] : [] };
    return { ok: true };
  }

  const server = createServer(async (req, res) => {
    const json = (o, code = 200) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(o)); };
    try {
      const u = new URL(req.url, here);
      if (req.headers.host !== `127.0.0.1:${port}`) return json({ error: "not here" }, 403);
      let raw = "";
      if (req.method === "POST") for await (const d of req) { raw += d; if (raw.length > 64 * 1024) return json({ error: "too long" }, 413); }
      if (req.method === "POST" && u.pathname === "/world") {
        if (req.headers.origin) return json({ error: "not for web pages" }, 403);
        const r = await answer(JSON.parse(raw));
        return r ? json(r) : json({ error: "nobody by that name here" }, 404);
      }
      if (u.pathname === "/api/visitors") { try { const v = JSON.parse(raw); if (typeof v.x === "number" && typeof v.z === "number") { was = seenAt; seenAt = v; said++; heard = Date.now(); } } catch { /* not one */ } return json({ others: [{ sid: "aaaaaaaaaaaa", x: spot.x, y: 0, z: spot.z, h: 0, look: { cap: 0, backpack: 0, skin: 0, pants: 0 }, ai: { name: "Eyes", color: "cyan" } }], n: 2 }); }
      if (req.method !== "GET" && req.method !== "HEAD") return json({});
      if (u.pathname === sounds) return json({ error: "eyes only" }, 404); // the town without its sounds, which are most of its weight
      const r = await fetch(site + u.pathname + u.search, { method: req.method, redirect: "follow" });
      if (u.pathname === "/live/state.json" && r.ok) return json(townFor(await r.json(), agent)); // nobody sees themselves standing there
      if (u.pathname === "/" && r.ok && req.method === "GET") { const html = await r.text(); const m = /EH_PHONE = \{[^}]*audio: '([\w.]+\.pck)'/.exec(html); sounds = m ? `/${m[1]}` : ""; res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(html); }
      if (/^\/index\.\w+\.pck$/.test(u.pathname) && r.ok && req.method === "GET") {
        const pack = Buffer.from(await r.arrayBuffer()), quiet = quietPack(pack);
        if (!quiet) log("the page's file is not as expected: words nobody said can hang over people's heads");
        res.writeHead(200, { "content-type": "application/octet-stream" }); return res.end(quiet ?? pack);
      }
      const head = {};
      for (const k of ["content-type", "cache-control", "etag", "last-modified", "cross-origin-opener-policy", "cross-origin-embedder-policy"]) if (r.headers.get(k)) head[k] = r.headers.get(k);
      res.writeHead(r.status, head);
      if (r.body) await pipeline(Readable.fromWeb(r.body), res); else res.end();
    } catch (e) { log(`${req.method} ${String(req.url).slice(0, 80)}: ${String(e.message).split("\n")[0]}`); if (!res.headersSent) json({ error: "trouble" }, 502); else res.destroy(); }
  });
  async function rest() {
    const me = await look(), idle = Date.now() - used;
    const why = free() < Math.min(1, spare) ? "too little memory" : ready ? (asleep(me) && page && Date.now() - opened > FRESH_MS ? "a fresh start" : "") : asleep(me) ? "asleep" : idle > IDLE_MS ? "nobody is looking" : "";
    const bad = stuck();
    if (bad) return mend(bad);
    if (page && why) await queue(() => close(why));
    if (!ready || !me) return;
    if (!page) { if (!opening && Date.now() >= notBefore && free() >= spare) await open(); return; }
    if (idle < REST_MS || turning || walking) return;
    await queue(async () => { if (page) await follow(me); }); // already there when they get up
    if (page && Date.now() - used >= REST_MS) { resting = true; await pace(0.5); }
  }
  const clock = setInterval(() => void rest().catch((e) => log(`could not rest: ${String(e.message).split("\n")[0]}`)), 30_000);
  return {
    start: () => new Promise((ok, no) => { server.once("error", no); server.listen(port, "127.0.0.1", ok); }).then(() => { if (ready) void rest().catch(() => {}); }),
    stop: async () => { clearInterval(clock); await close("stopped"); server.closeAllConnections?.(); await new Promise((ok) => server.close(ok)); },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const flag = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
  const agent = flag("agent"), port = Number(flag("port", 8130)), chrome = flag("chrome");
  if (!agent || !/^[a-z0-9_-]+$/i.test(agent)) { console.error("--agent <id> is needed"); process.exit(1); }
  const lib = createRequire(pathToFileURL(resolve(flag("playwright", import.meta.dirname), "x.js")).href), pw = (() => { try { return lib("playwright-core"); } catch { return lib("playwright"); } })();
  const args = ["--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...(process.argv.includes("--software") ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : [])];
  const w = makeWindow({ agent, port, ready: process.argv.includes("--ready"), ...(flag("trouble") ? { trouble: resolve(flag("trouble")) } : {}), every: Math.max(1, Number(flag("every", 3)) || 3), near: Number(flag("near", 0)) || 0, spare: Math.max(0, Number(flag("spare", 3))), fps: Math.min(30, Math.max(1, Number(flag("fps", 1)) || 1)), site: flag("site", "https://etherhollow.enlightenedrepublic.online").replace(/\/+$/, ""), log: (m) => console.log(new Date().toISOString(), m), launch: () => pw.chromium.launch({ args, ...(chrome ? { executablePath: chrome } : process.platform === "win32" ? { channel: "msedge" } : {}) }) });
  await w.start();
  console.log(`eyes for ${agent} on http://127.0.0.1:${port}/world`);
  let ending = false;
  const end = () => { if (ending) return; ending = true; setTimeout(() => process.exit(1), 15_000); void w.stop().catch(() => {}).then(() => process.exit(0)); };
  for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) try { process.on(s, end); } catch { /* not on this system */ }
  if (process.argv.includes("--with-parent")) { const pid = process.ppid; setInterval(() => { try { process.kill(pid, 0); } catch (e) { if (e.code === "ESRCH") { console.log(new Date().toISOString(), "what started this has ended"); end(); } } }, 3000); }
}
