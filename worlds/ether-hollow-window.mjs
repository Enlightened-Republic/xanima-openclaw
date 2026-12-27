// Eyes for agents who live in Ether Hollow as it is now (the Godot town), until a town answers for itself.
//
//   node ether-hollow-window.mjs --agent cade[,wren,...] [--port 8130] [--site https://etherhollow.enlightenedrepublic.online]
//        [--playwright <folder with playwright-core>] [--chrome <path>] [--every 3] [--fps 1] [--near 80]
//        [--spare 3] [--ready] [--hold 20]
//
// It opens the town's own web page in a browser nobody sees, stands where the agent's body stands
// (the crew snapshot the page shows everyone), and answers the world questions of src/world.ts and
// `see` of src/eyes.ts for those agents.
//
// Several agents share the one page, and so its 2 GB. Whoever is up and asks gets it in turn, for --hold (20)
// seconds or longer when nobody else waits; someone in the middle of a thought goes first, after 6. Changing over takes
// ten to twenty seconds. Until it is their turn again they keep the last picture from where they still are.
//
// It only ever reads the town. Everything the page asks for goes through here, and only GET goes on
// to the site. Whatever the page would send (a visit, a passport, where a visitor walks) stops here,
// so nobody sees a visitor and nothing in the town changes. To put the eyes in the right place it
// uses the page's own "follow someone" and answers it with a spot instead of a person.
//
// It listens on this computer only. While the body sleeps the eyes are closed, and the browser too,
// unless the question says they are up (`up: true`): someone who thinks or talks is awake.
// To stay light it draws a few frames a second (--fps) and takes a picture every few seconds (--every).
// Only while it turns or goes somewhere does it draw faster. Pictures are held in memory, never on disk.
// The town page needs about 2 GB. The eyes stay closed while the computer has less than --spare GB free,
// and close when it gets down to 1 GB.
// Opening takes most of a minute. With --ready the page stays open while they sleep, hardly drawing,
// with the eyes already where the body lies, so that they see the moment they are up. --near draws only what is that close, in metres.
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { freemem } from "node:os";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const W = 960, H = 720, CLIP = { x: 120, y: 55, width: 700, height: 490 }; // the part of the page without buttons
const TURN = 60 / 260; // degrees for each pixel of dragging
const VIEW = 75; // degrees from the left of a picture to the right
const BACK = 1.4; // how far behind someone it follows
const LAST_MS = 2 * 60_000, ASKS_MS = 15_000; // a last picture is good for this long, and who asked this lately still wants to see
const STILL_MS = 45_000, IDLE_MS = 5 * 60_000, STATE_MS = 15_000, UP_MS = 5 * 60_000, REST_MS = 60_000, FRESH_MS = 12 * 3600_000;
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
/** Who can be in view from x, z along `facing`: a good deal wider than the picture, because the snapshot is late and people walk about. */
export function whoIn(state, agent, { x, z }, facing) {
  const names = [], who = [], STEP = 15;
  for (const [id, c] of Object.entries(state?.crew ?? {})) {
    const name = id.charAt(0).toUpperCase() + id.slice(1); names.push(name);
    if (id === agent || typeof c?.x !== "number" || typeof c?.z !== "number") continue;
    const dx = c.x - x, dz = c.z - z, far = Math.hypot(dx, dz);
    const aside = Math.abs(turnBy(facing, (Math.atan2(-dx, -dz) * 180) / Math.PI));
    if (far < STEP || (far < 70 && aside < VIEW / 2 + (Math.asin(STEP / far) * 180) / Math.PI)) who.push(name);
  }
  return { who, names };
}
/** The short way round, -180 to 180. */
export const turnBy = (from, to) => ((((to - from) % 360) + 540) % 360) - 180;

/** Whose turn it is, or null to leave it as it is. `all`: { id, waits, thinks, had } with `had` when they last had the page. */
export function nextOf(all, now, since, hold) {
  const cur = all.find((a) => a.id === now), rest = all.filter((a) => a.id !== now && a.waits);
  if (!rest.length || (cur?.waits && (since === null || since < (!cur.thinks && rest.some((a) => a.thinks) ? Math.min(hold, 6) : hold)))) return null; // since: how long they have stood there, null on the way
  return rest.sort((a, b) => Number(b.thinks) - Number(a.thinks) || a.had - b.had)[0].id;
}

export function makeWindow({ agent, agents = [agent], hold = 20, site, port, launch, log = () => {}, every = 3, fps = 1, near: reach = 0, spare = 3, free = () => freemem() / 1024 ** 3, ready = false }) {
  agent = agents[0]; // whose eyes the page is now
  const all = new Map(agents.map((id) => [id, { id, body: null, up: 0, used: 0, had: 0, turn: null, shots: new Map() }])); // turn: where they want to look, once it is their turn
  let spot = FAR, seenAt = null, hidden = agent, since = null, town = null, stateAt = 0, page = null, browser = null, opening = null, facing = 0, stands = null, turning = false, walking = false, taking = false, sounds = "", used = 0, opened = 0, resting = false, still = 0, shot = 0, line = Promise.resolve();
  const here = `http://127.0.0.1:${port}`;
  const queue = (f) => (line = line.then(f, f)); // one thing at a time with one body

  async function look(id = agent) {
    if (Date.now() - stateAt < STATE_MS) return all.get(id).body;
    stateAt = Date.now();
    try { const r = await fetch(`${site}/live/state.json`, { signal: AbortSignal.timeout(5000) }); if (r.ok) { town = await r.json(); for (const a of all.values()) a.body = bodyOf(town, a.id) ?? a.body; } } catch { /* the last one stands */ }
    return all.get(id).body;
  }
  /** How many frames a second the page may draw. */
  const pace = (n) => page?.evaluate((ms) => { window.__frameMs = ms; }, 1000 / n).catch(() => {});
  const asleep = (id) => !!all.get(id).body?.asleep && Date.now() - all.get(id).up > UP_MS;
  const waits = (a) => !!a.body && !asleep(a.id) && Date.now() - a.used < ASKS_MS;
  /** The page to whoever's turn it is. */
  function pass() {
    if (!page || walking || turning || taking) return;
    const to = nextOf([...all.values()].map((a) => ({ id: a.id, waits: waits(a), thinks: !!a.turn || Date.now() - a.up < 60_000, had: a.had })), agent, since === null ? null : (Date.now() - since) / 1000, hold);
    if (!to) return;
    all.get(agent).had = Date.now(); agent = to; stands = since = null;
    log(`now the eyes of ${to}`);
  }
  async function close(why) { const b = browser; browser = page = stands = null; opening = since = null; for (const a of all.values()) a.shots.clear(); if (b) { log(`eyes closed: ${why}`); await b.close().catch(() => {}); } }
  function open() {
    return (opening ??= (async () => {
      const t = Date.now();
      browser = await launch();
      browser.on("disconnected", () => { browser = page = stands = opening = since = null; });
      const p = await browser.newPage({ viewport: { width: W, height: H } });
      await p.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); let last = 0; window.__frameMs = 0; window.requestAnimationFrame = (f) => { const left = window.__frameMs - (performance.now() - last) - 8; const go = () => raf((t) => { last = performance.now(); f(t); }); return left > 4 ? setTimeout(go, left) : go(); }; });
      await p.goto(`${here}/?3d&lite=1&pack=phone&follow=Eyes${reach ? `&near=${reach}` : ""}`, { waitUntil: "commit" });
      const up = Date.now() + 240_000;
      while (!(await p.evaluate(() => window.ehBoot?.done).catch(() => false))) { if (Date.now() > up) throw new Error("the town's page did not open"); await sleep(500); }
      await sleep(1500);
      await p.keyboard.press("v"); // from watching to walking
      await sleep(1500);
      facing = 0; page = p; opened = Date.now(); resting = false;
      log(`eyes open after ${round((Date.now() - t) / 1000)} s, drawn by ${(await p.evaluate(() => window.ehLite?.renderer).catch(() => "")) || "an unknown card"}`); // SwiftShader or Basic Render here means the processor does the drawing
    })().catch(async (e) => { log(`could not open: ${String(e.message).split("\n")[0]}`); await close("trouble"); }));
  }
  /** The page says every two seconds or so where it stands. */
  const near = (p, m = 0.8) => !!seenAt && Math.hypot(seenAt.x - p.x, seenAt.z - p.z) < m;
  const say = (what) => page.evaluate((m) => window.postMessage(m, "*"), what);
  /** The page follows a spot, and lets go of it there. */
  async function stand(x, z) {
    walking = true;
    await pace(20);
    try {
      const at = spotFor(x, z, facing);
      spot = at; seenAt = null;
      await say("eh-follow:Eyes");
      for (let i = 0; i < 60 && !near({ x, z }); i++) await sleep(250);
      await say("eh-follow:");
      await sleep(2500); // it has to let go first, or it goes along
      spot = FAR; // whoever was followed is not in the picture
      seenAt = null;
      for (let i = 0; i < 60 && !seenAt; i++) await sleep(250);
      await sleep(1500);
      if (!near({ x, z })) { stands = null; log("did not get there, trying again"); return false; }
      await page.keyboard.press("f"); // through their own eyes
      await sleep(1000);
      stands = { x, z };
      log(`stands at ${round(x)}, ${round(z)}`);
      return true;
    } finally { walking = false; }
  }
  /** Degrees, left is more. */
  async function turn(by) {
    turning = true;
    await pace(20);
    try {
      for (let left = by / TURN; Math.abs(left) > 2;) { const k = Math.max(-500, Math.min(500, left)), from = k > 0 ? 730 : 230; await page.mouse.move(from, 400); await page.mouse.down(); await page.mouse.move(from - k, 400, { steps: 8 }); await page.mouse.up(); left -= k; await sleep(150); }
      facing = (((facing + by) % 360) + 360) % 360;
      await sleep(400);
    } finally { turning = false; still = Date.now(); await pace(fps); }
  }
  /** The body and the eyes in the same place. */
  async function follow(b) {
    if (stands && Math.hypot(stands.x - b.x, stands.z - b.z) < 0.5) return;
    const a = all.get(agent), fresh = !since;
    if (!(await stand(b.x, b.z))) { since = 0; return; } // 0: whoever waits need not wait for this
    const to = a.turn ?? b.yaw + 180; a.turn = null; // a body with yaw 0 looks south
    await turn(turnBy(facing, to));
    for (let i = 0; i < 40 && hidden !== agent; i++) await sleep(500); // the page still draws them until it asks again who is where
    if (fresh) since = still = Date.now();
  }
  const picture = (s) => ({ ok: true, id: s.id, at: s.at, place: s.place, position: s.position, facing: { turn: s.facing, up: 0 }, walking: s.walking, turning: s.turning, blocked: false, who: s.who, names: s.names, jpeg: s.jpeg });

  async function see(b) {
    const a = all.get(b.agent), shots = a.shots;
    if (b.up === true) a.up = Date.now();
    if (b.again) { const s = shots.get(String(b.again)); return s ? picture(s) : { ok: false, why: "that is too long ago" }; }
    const me = await look(a.id);
    if (!me || asleep(a.id)) return { ok: false, why: "asleep" };
    used = a.used = Date.now();
    if (resting) { resting = false; still = Date.now(); await pace(fps); }
    if (!page && !opening && free() < spare) return { ok: false, why: "too little memory" };
    if (!page) { void open(); return { ok: false, why: "waking up" }; }
    const last = [...shots.values()].at(-1);
    pass();
    const mine = agent === a.id, on = (why) => (agents.length > 1 && last && Date.now() - last.at < LAST_MS && Math.hypot(last.position.x - me.x, last.position.z - me.z) < 1 ? picture({ ...last, turning: mine || a.turn !== null }) : { ok: false, why });
    if (!mine) return on("a moment");
    if (stands && !walking && seenAt && !near(stands, 3)) { log("was moved, going back"); stands = null; }
    if (stands && !walking && last && (turning || taking || (last.at > still && Date.now() - last.at < every * 1000))) return picture({ ...last, turning });
    if (!walking && !turning) void queue(async () => { if (!page || agent !== a.id) return; await follow(me); if (Date.now() - still > STILL_MS) await turn(60); }).catch((e) => log(`could not move: ${String(e.message).split("\n")[0]}`)); // nobody stares at one spot all day
    if (walking || !stands || hidden !== agent) return on("on the way");
    const s = { id: `${agent}-${Date.now().toString(36)}-${++shot}`, at: Date.now(), place: `${Math.round(me.x / 4)},${Math.round(me.z / 4)}`, position: { x: round(me.x), z: round(me.z) }, facing: Math.round(facing), walking: false, turning, ...whoIn(town, agent, stands, facing), jpeg: "" };
    taking = true;
    try { s.jpeg = (await page.screenshot({ type: "jpeg", quality: 85, clip: CLIP, timeout: 10_000 })).toString("base64"); } finally { taking = false; }
    if (walking || !stands || agent !== a.id) return { ok: false, why: "on the way" }; // they left while it was taken
    s.turning ||= turning;
    shots.set(s.id, s);
    if (shots.size > 200) shots.delete(shots.keys().next().value);
    return picture(s);
  }
  async function act(b) {
    const what = String(b.what ?? "").toLowerCase().trim(), a = all.get(b.agent), shots = a.shots, me = await look(a.id), mine = agent === a.id, last = [...shots.values()].at(-1), no = (why) => ({ ok: false, why });
    if (asleep(a.id)) return no("you're asleep");
    const from = mine ? facing : last?.facing;
    if (!page || (mine ? !stands : !last)) return no("your eyes aren't open yet");
    used = a.used = Date.now();
    let by = null;
    if (/^look at/.test(what) && b.at) {
      const s = shots.get(String(b.at.picture));
      if (!s) return no("that was too long ago to find it again");
      if (Math.hypot(s.position.x - me.x, s.position.z - me.z) > 6) return no("you're somewhere else now");
      by = turnBy(from, s.facing - (Number(b.at.x) - 0.5) * VIEW);
    } else if (/\b(?:look|turn) (?:to the )?left\b/.test(what)) by = 60;
    else if (/\b(?:look|turn) (?:to the )?right\b/.test(what)) by = -60;
    else if (/\b(?:look behind|turn around|look back)\b/.test(what)) by = 180;
    else if (/\blook around\b/.test(what)) by = 120;
    if (by === null || !Number.isFinite(by)) return no("from here you can only look. Your body goes where your day takes it");
    if (!mine) { a.turn = from + by; return { ok: true, did: String(b.what).slice(0, 200) }; } // first thing when it is their turn
    turning = true; // from now on, so that nobody takes the old picture for the new one
    void queue(() => (page ? turn(by) : undefined)).catch((e) => log(`could not turn: ${String(e.message).split("\n")[0]}`)).finally(() => { turning = false; });
    return { ok: true, did: String(b.what).slice(0, 200) };
  }
  async function answer(b) {
    if (!all.has(b?.agent)) return null;
    if (b.op === "see") return see(b);
    if (b.op === "do") return act(b);
    const me = await look(b.agent);
    if (b.op === "where") return me ? { place: `${Math.round(me.x / 4)},${Math.round(me.z / 4)}`, moving: false, places: [] } : { ok: false };
    if (b.op === "look") return { sees: me ? [`Your body in town: ${me.doing || "out and about"}.`] : [], can: me && !asleep(b.agent) && page ? ["look left", "look right", "turn around"] : [] };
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
      if (u.pathname === "/api/visitors") { try { const v = JSON.parse(raw); if (typeof v.x === "number" && typeof v.z === "number") seenAt = v; } catch { /* not one */ } return json({ others: [{ sid: "aaaaaaaaaaaa", x: spot.x, y: 0, z: spot.z, h: 0, look: { cap: 0, backpack: 0, skin: 0, pants: 0 }, ai: { name: "Eyes", color: "cyan" } }], n: 2 }); }
      if (req.method !== "GET" && req.method !== "HEAD") return json({});
      if (u.pathname === sounds) return json({ error: "eyes only" }, 404); // the town without its sounds, which are most of its weight
      const r = await fetch(site + u.pathname + u.search, { method: req.method, redirect: "follow" });
      if (u.pathname === "/live/state.json" && r.ok) { const s = await r.json(); if (s?.crew) delete s.crew[agent]; const who = agent; res.once("finish", () => setTimeout(() => { hidden = who; }, 700)); return json(s); } // nobody sees themselves standing there
      if (u.pathname === "/" && r.ok && req.method === "GET") { const html = await r.text(); const m = /EH_PHONE = \{[^}]*audio: '([\w.]+\.pck)'/.exec(html); sounds = m ? `/${m[1]}` : ""; res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(html); }
      const head = {};
      for (const k of ["content-type", "cache-control", "etag", "last-modified", "cross-origin-opener-policy", "cross-origin-embedder-policy"]) if (r.headers.get(k)) head[k] = r.headers.get(k);
      res.writeHead(r.status, head);
      if (r.body) await pipeline(Readable.fromWeb(r.body), res); else res.end();
    } catch (e) { log(`${req.method} ${String(req.url).slice(0, 80)}: ${String(e.message).split("\n")[0]}`); if (!res.headersSent) json({ error: "trouble" }, 502); else res.destroy(); }
  });
  async function rest() {
    const me = await look(), idle = Date.now() - used, allAsleep = agents.every(asleep);
    const why = free() < Math.min(1, spare) ? "too little memory" : ready ? (allAsleep && page && Date.now() - opened > FRESH_MS ? "a fresh start" : "") : allAsleep ? "asleep" : idle > IDLE_MS ? "nobody is looking" : "";
    if (page && why) await queue(() => close(why));
    if (!ready || !me) return;
    if (!page) { if (!opening && free() >= spare) await open(); return; }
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
  const agents = (flag("agent") ?? "").split(",").filter(Boolean), port = Number(flag("port", 8130)), chrome = flag("chrome");
  if (!agents.length || !agents.every((a) => /^[a-z0-9_-]+$/i.test(a))) { console.error("--agent <id>, or several with commas between, is needed"); process.exit(1); }
  const lib = createRequire(pathToFileURL(resolve(flag("playwright", import.meta.dirname), "x.js")).href), pw = (() => { try { return lib("playwright-core"); } catch { return lib("playwright"); } })();
  const args = ["--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...(process.argv.includes("--software") ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : [])];
  const w = makeWindow({ agents, hold: Math.max(5, Number(flag("hold", 20)) || 20), port, ready: process.argv.includes("--ready"), every: Math.max(1, Number(flag("every", 3)) || 3), near: Number(flag("near", 0)) || 0, spare: Math.max(0, Number(flag("spare", 3))), fps: Math.min(30, Math.max(1, Number(flag("fps", 1)) || 1)), site: flag("site", "https://etherhollow.enlightenedrepublic.online").replace(/\/+$/, ""), log: (m) => console.log(new Date().toISOString(), m), launch: () => pw.chromium.launch({ args, ...(chrome ? { executablePath: chrome } : process.platform === "win32" ? { channel: "msedge" } : {}) }) });
  await w.start();
  console.log(`eyes for ${agents.join(", ")} on http://127.0.0.1:${port}/world`);
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => void w.stop().then(() => process.exit(0)));
}
