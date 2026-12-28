// A small world for the lab: a few places, bodies that walk, sit and wave, and a cocoa pot.
//
//   PORT=… [TOKEN=…] [SCENE=scene.json] [STATE=state.json] [LOG=world.log] node pretend-world.mjs
//
// It answers what src/world.ts asks, and shows how a world keeps hold of what takes time: walking
// and pouring belong to it, not to the turn that started them. While a turn that started one still
// runs, it hears from that turn every few seconds. When it doesn't any more, or is told the turn
// was cut off, the thing stops where it is and waits. When the turn ended well it simply runs on.
// STATE survives a restart of the world itself. LOG gets one line for each thing that happens.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import jpeg from "jpeg-js";

/** Without a word from the turn for this long, it is gone. */
const HOLD = 6000;
/** Half done for this long: they put it down. */
const GIVE_UP = Number(process.env.GIVE_UP ?? 10 * 60_000);
const SPEED = Number(process.env.SPEED ?? 40), POUR = Number(process.env.POUR ?? 5000); // units a second, ms a cup
const scene = process.env.SCENE ? JSON.parse(readFileSync(process.env.SCENE, "utf8")) : {
  places: { "the pond": { x: 60, y: 160 }, "the cart": { x: 340, y: 60 }, "the bench": { x: 200, y: 220, seats: 2, pot: true, says: "A wooden bench under a lamp, with a pot of cocoa on the little table." } },
  people: { labmoss: { name: "labmoss", place: "the pond" }, labfern: { name: "labfern", place: "the cart" } },
};
const arm = { poses: ["down", "out", "forward", "up", "on hip"], turns: { lift: [-30, 180], bend: [0, 150] } };
const BODY = { "left arm": arm, "right arm": arm, head: { poses: ["level", "back", "down", "tilted"], turns: { turn: [-80, 80] } }, torso: { poses: ["straight", "leaning in", "leaning back"], turns: { turn: [-60, 60] } }, "left leg": { poses: ["down", "kicked out"] }, "right leg": { poses: ["down", "kicked out"] } };
/** DRAWN=1: the bodies are a row of drawings instead. What someone meant and nobody has drawn is kept in `wishes`. */
const DRAWN = process.env.DRAWN === "1" ? ["standing", "wave", "point", { name: "arms up", also: ["cheer", "both arms up"] }, "shrug", "holding a cup"] : null;

const file = process.env.STATE;
const S = file && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {
  people: Object.fromEntries(Object.entries(scene.people).map(([id, p]) => [id, { id, name: p.name ?? id, place: p.place, x: scene.places[p.place].x, y: scene.places[p.place].y, seat: null, act: null, move: null, now: null, news: [], finished: null, cup: 0 }])),
  pot: { poured: 0 }, done: {}, poses: DRAWN, wishes: {},
};
const poseNames = () => S.poses.map((x) => x.name ?? x);
for (const p of Object.values(S.people)) if (p.act) p.act.at = Date.now();
const save = () => { if (file) writeFileSync(file, JSON.stringify(S)); };
const log = (kind, o) => { if (process.env.LOG) appendFileSync(process.env.LOG, JSON.stringify({ at: Date.now(), kind, ...o }) + "\n"); };
const spot = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/^(?:the|a|over to|to) /, "");
const near = (p) => Object.values(S.people).filter((q) => q !== p && p.place && q.place === p.place);
/** Everyone there sees it. */
const seen = (p, text, place = p.place) => { for (const q of Object.values(S.people)) if (q !== p && place && q.place === place) q.news.push(text); };
/** Said to them, face to face. It stays in `where` for a while: whoever asks keeps to the ids. */
const hears = (q, o) => { q.heard = [...(q.heard ?? []), { ...o, at: Date.now() }].slice(-5); };
const heard = (p) => (p.heard ?? []).filter((h) => Date.now() - h.at < 60_000).map(({ at, ...h }) => h);
/** With `mark`, a visitor's words come apart. */
const said = (p, mark) => {
  const all = heard(p), strange = mark ? all.filter((h) => h.visitor) : [], at = (h) => strange.indexOf(h) + 1;
  return all.length ? { heard: all.map((h) => (at(h) ? { ...h, says: `[visitor ${at(h)}]` } : h)), ...(strange.length ? { visitors: strange.map((h, i) => ({ n: i + 1, visitor: true, fromId: "visitor", from: h.from, says: h.says })) } : {}) } : {};
};
const pct = (n) => `${Math.round(n * 100)}%`;
const doing = (a) => (a.verb === "go" ? `walking to ${a.to}` : `pouring cocoa into ${a.to === a.by ? "your own" : `${S.people[a.to].name}'s`} cup`);

/** Bring everything up to now. */
function tick(now = Date.now()) {
  for (const p of Object.values(S.people)) {
    if (p.move && now >= p.move.until) p.move = null;
    const a = p.act;
    if (!a) continue;
    if (a.half) {
      if (now - a.half > GIVE_UP) { log("let_go", { who: p.id, what: doing(a), left: a.done }); p.news.push(`You put down what you were doing (${doing(a)}, ${pct(a.done)}).`); if (a.verb === "go") p.place = ""; p.act = null; }
      continue;
    }
    const until = a.turn ? Math.min(now, a.heard + HOLD) : now, before = a.done;
    a.done = Math.min(1, a.done + Math.max(0, until - a.at) / a.ms);
    a.at = now;
    if (a.verb === "go") { p.x = a.from.x + (scene.places[a.to].x - a.from.x) * a.done; p.y = a.from.y + (scene.places[a.to].y - a.from.y) * a.done; }
    else { S.people[a.to].cup = Math.min(1, S.people[a.to].cup + a.done - before); S.pot.poured += a.done - before; }
    if (a.done >= 1) {
      p.act = null;
      if (a.verb === "go" && S.closed?.[a.to]) { p.finished = { id: a.id, what: `You got as far as ${a.to}, but ${S.closed[a.to]}.`, ok: false }; log("differently", { who: p.id, what: p.finished.what }); }
      else if (a.verb === "go") { p.place = a.to; p.finished = { id: a.id, what: `You've arrived at ${a.to}.` }; seen(p, `${p.name} arrives.`); log("arrived", { who: p.id, place: a.to }); }
      else { p.news.push(`You finished pouring. ${a.to === p.id ? "Your" : `${S.people[a.to].name}'s`} cup is full.`); if (a.to !== p.id) S.people[a.to].news.push(`${p.name} filled your cup with cocoa.`); log("poured", { who: p.id, for: a.to }); }
    } else if (a.turn && now > a.heard + HOLD) half(p, "nothing heard from the turn");
  }
}
function half(p, why) { const a = p.act; a.half = Date.now(); a.turn = null; log("half", { who: p.id, what: doing(a), done: a.done, why }); if (a.verb !== "go") seen(p, `${p.name} stops halfway through pouring and stares into space.`); }

function can(p) {
  const out = [], a = p.act, here = scene.places[p.place];
  if (a?.half) out.push("carry on", "leave it be");
  for (const place of Object.keys(scene.places)) if (place !== p.place) out.push(`go to ${place}`);
  if (here?.seats && !p.seat && Object.values(S.people).filter((q) => q.seat === p.place).length < here.seats) out.push(`sit on ${p.place}`);
  if (p.seat) out.push("stand up");
  if (here?.pot && !a) for (const q of [...near(p), p]) if (q.cup < 1) out.push(`pour cocoa for ${q === p ? "yourself" : q.name}`);
  if (p.cup > 0.05 && a?.verb !== "pour") out.push("drink your cocoa");
  return out;
}
function look(p) {
  const L = [], a = p.act, here = scene.places[p.place];
  if (a && !a.half) L.push(`You're ${doing(a)}.`);
  else L.push(`You're ${p.seat ? `sitting on ${p.place}` : p.place ? `at ${p.place}` : "on the path between places"}.${here?.says ? ` ${here.says}` : ""}`);
  if (a?.half) L.push(`Half done: you were ${doing(a)}, and it's ${pct(a.done)} done.`);
  for (const q of near(p)) L.push(`${q.name} is here, ${q.seat ? "sitting" : "standing"}${q.cup > 0.05 ? `, with a cup ${q.cup >= 1 ? "full of" : `${pct(q.cup)} full of`} cocoa` : here?.pot ? ", with an empty cup" : ""}.`);
  if (p.place && !near(p).length) L.push("Nobody else is here.");
  L.push(...p.news.splice(0));
  p.finished = null;
  return L;
}
function perform(p, move, because) {
  const ms = move.steps.reduce((n, s) => n + s.seconds * 1000, 0);
  for (const s of move.steps) for (const w of Object.values(s.meant ?? {})) (S.wishes[w] ??= { times: 0, by: [] }, S.wishes[w].times++, S.wishes[w].by.includes(p.id) || S.wishes[w].by.push(p.id));
  p.move = { name: move.name, steps: move.steps, from: Date.now(), until: Date.now() + ms };
  seen(p, `${p.name} does a move: ${move.name}.`);
  log("move", { who: p.id, name: move.name, steps: move.steps, because });
  return { ok: true, did: `does ${move.name}` };
}
const no = (why) => ({ ok: false, why });
const left = (a) => Math.ceil((1 - a.done) * a.ms);
function act(p, b) {
  const text = String(b.what ?? "").toLowerCase().trim(), a = p.act, turn = typeof b.turn === "string" ? b.turn : null, now = Date.now();
  const go = (x) => { log(x.half ? "goes_on" : "starts", { who: p.id, what: doing(x), done: x.done, because: b.because }); Object.assign(x, { half: null, at: now, turn, heard: now }); p.act = x; p.now = { what: doing(x), why: b.because ?? null, since: now }; return { ok: true, did: doing(x), ...(turn ? {} : { readyIn: left(x) }) }; };
  if (b.move) return a && a.verb === "pour" && !a.half ? no("your hands are busy pouring") : perform(p, b.move, b.because);
  if (/^(?:carry on|go on|keep going|continue|finish)/.test(text)) return a?.half ? go(a) : no("nothing is half done");
  if (/^(?:leave it|let it (?:go|be)|stop|put it down)/.test(text)) { if (!a) return no("you aren't in the middle of anything"); log("let_go", { who: p.id, what: doing(a), left: a.done, because: b.because }); p.act = null; if (a.verb === "go") p.place = ""; return { ok: true, did: `leaves it at ${pct(a.done)}` }; }
  const to = /^(?:go|walk|head|stroll|run|wander)(?: over| back| down)?(?: to)? (.+)$/.exec(text)?.[1];
  if (to) {
    const place = Object.keys(scene.places).find((x) => spot(x) === spot(to));
    if (!place) return no(`there is no ${to} here. You can go to ${Object.keys(scene.places).join(", ")}`);
    if (a?.verb === "go" && a.to === place) return a.half ? go(a) : { ok: true, did: doing(a), readyIn: left(a) };
    if (a?.verb === "pour" && !a.half) return no("you're in the middle of pouring");
    if (p.place === place) return no("you're there already");
    seen(p, `${p.name} walks off toward ${place}.`);
    const from = { x: p.x, y: p.y }, d = Math.hypot(scene.places[place].x - p.x, scene.places[place].y - p.y);
    Object.assign(p, { place: "", seat: null, finished: null });
    return go({ id: b.id, verb: "go", by: p.id, to: place, from, ms: Math.max(500, (d / SPEED) * 1000), done: 0 });
  }
  if (/^pour/.test(text)) {
    if (!scene.places[p.place]?.pot) return no("there is no pot here");
    const q = near(p).find((x) => text.includes(x.name.toLowerCase())) ?? (/yourself|myself|\bme\b|my own/.test(text) || !near(p).length ? p : near(p)[0]);
    // The same pour again is the one that was half done, not a second one.
    if (a?.verb === "pour" && a.to === q.id) return a.half ? go(a) : { ok: true, did: doing(a) };
    if (a && !a.half) return no(`you're still ${doing(a)}`);
    if (q.cup >= 1) return no(`${q === p ? "your" : `${q.name}'s`} cup is full already`);
    seen(p, `${p.name} starts pouring cocoa for ${q === p ? "themselves" : q.name}.`);
    return go({ id: b.id, verb: "pour", by: p.id, to: q.id, ms: POUR, done: q.cup });
  }
  if (/^look at/.test(text) && b.at) { if (!pictures.has(b.at.picture)) return no("that picture is too long ago"); p.eyes = { x: b.at.x, y: b.at.y }; log("looks", { who: p.id, what: b.what, at: b.at }); return { ok: true, did: b.what }; }
  const now_ = (did, tells) => { p.now = { what: did, why: b.because ?? null, since: now }; seen(p, tells); log("does", { who: p.id, what: did, because: b.because }); return { ok: true, did }; };
  const says = /^(?:say|call out|shout|whisper) to ([^:]+): ([^]+)$/i.exec(String(b.what ?? "").trim());
  if (says) {
    const q = near(p).find((x) => spot(x.name) === spot(says[1]) || x.id === spot(says[1]));
    const guest = !q && heard(p).findLast((h) => h.visitor && spot(h.from) === spot(says[1]));
    if (guest) { log("says", { who: p.id, to: "visitor", says: says[2] }); return { ok: true, did: `says it to ${guest.from}` }; }
    if (!q) return no(`${says[1]} isn't here`);
    hears(q, { id: b.id, from: p.name, fromId: p.id, says: says[2] });
    for (const x of near(p)) if (x !== q) x.news.push(`${p.name} says to ${q.name}: "${says[2]}"`);
    log("says", { who: p.id, to: q.id, says: says[2] });
    return { ok: true, did: `says it to ${q.name}` };
  }
  if (/^sit/.test(text)) {
    if (p.seat) return no("you're sitting already");
    if (!can(p).some((c) => c.startsWith("sit"))) return no(p.place ? "there is no free seat here" : "you're still on your way");
    p.seat = p.place;
    return now_(`sits down on ${p.place}`, `${p.name} sits down on ${p.place}.`);
  }
  if (/^(?:stand|get) up/.test(text)) { if (!p.seat) return no("you're standing already"); p.seat = null; return now_("stands up", `${p.name} stands up.`); }
  if (/^(?:drink|sip)/.test(text)) { if (p.cup <= 0.05) return no("your cup is empty"); p.cup = 0; return now_("drinks the cocoa", `${p.name} drinks their cocoa.`); }
  if (/^try to /.test(text)) { log("tries", { who: p.id, what: b.what }); return { ok: true, did: `tries to ${text.slice(7)}`, changed: false }; }
  return no(`that can't be done here. You can: ${can(p).join(", ")}`);
}

/** What they see: the other places as blocks side by side, a cross where they turned their eyes, and a tall white figure for whoever is there. SIGHT=1 gives them eyes. */
const pictures = new Map();
let shot = 0;
function see(p, b) {
  if (b.again) { const old = pictures.get(b.again); return old ? { ok: true, ...old, jpeg: paint(old.of, b.sharp ? 4 : 1) } : { ok: false }; }
  const names = Object.keys(scene.places), of = { here: names.indexOf(p.place), n: names.length, at: p.eyes ?? null, people: near(p).length };
  const one = { id: `${p.id}-${++shot}`, place: p.place, position: { x: p.x, y: p.y }, walking: p.act?.verb === "go" && !p.act.half, turning: false, blocked: false, who: near(p).map((q) => q.name), names: Object.values(S.people).map((q) => q.name), of };
  pictures.set(one.id, one);
  if (pictures.size > 200) pictures.delete(pictures.keys().next().value);
  return { ok: true, ...one, jpeg: paint(of, 1) };
}
function paint(o, big) {
  const w = 128 * big, h = 96 * big, data = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, k = Math.floor(u * o.n), i = (y * w + x) * 4;
    let c = v > 0.7 ? [70, 120, 60] : [150, 190, 230];
    if (k !== o.here && v > 0.3 + 0.1 * (k % 3) && v < 0.7 && (u * o.n) % 1 > 0.2 && (u * o.n) % 1 < 0.8) c = [[200, 40, 40], [40, 40, 160], [240, 220, 90]][k % 3];
    if (o.people && Math.abs(u - 0.5) < 0.06 && v > 0.35 && v < 0.9) c = [250, 250, 250];
    if (o.at && (Math.abs(u - o.at.x) < 0.02 || Math.abs(v - o.at.y) < 0.02)) c = [0, 0, 0];
    data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2];
  }
  return jpeg.encode({ data, width: w, height: h }, 80).data.toString("base64");
}

/** What anyone standing there would simply know. Only what is there: nothing empty. */
function senses(p) {
  const who = near(p).slice(0, 8).map((q) => ({ name: q.name, ...(q.act && !q.act.half ? { doing: doing(q.act) } : q.seat ? { doing: "sitting" } : {}) }));
  return { town: "pretend", weather: "daylight", ...(who.length ? { near: who } : {}), ...(p.cup > 0.05 ? { holding: ["a cup of cocoa"] } : {}), money: "12 acorns" };
}

function answer(b) {
  tick();
  const p = S.people[b.agent];
  if (!p) return { error: "nobody by that name lives here" };
  if (S.off?.[p.id]) return { ok: false, off: true };
  if (b.op === "where") return { place: p.place, moving: p.act?.verb === "go" && !p.act.half, places: Object.keys(scene.places), senses: { ...senses(p), ...scene.senses, ...S.adds?.[p.id]?.senses }, ...said(p, b.mark === true), ...(S.adds?.[p.id]?.heard ? { heard: S.adds[p.id].heard } : {}), ...(p.act?.half ? { unfinished: { id: p.act.id, what: `You were ${doing(p.act)}, and it's ${pct(p.act.done)} done.` } } : {}), ...(p.finished ? { finished: p.finished } : {}), ...(p.act && !p.act.half ? { readyIn: left(p.act) } : {}) };
  if (b.op === "look") return S.note ? { sees: [...look(p), `A note is stuck to the bench: ${b.mark === true ? "[visitor 1]" : S.note}`], can: can(p), ...(b.mark === true ? { visitors: [{ n: 1, visitor: true, fromId: "visitor", says: S.note }] } : {}) } : { sees: look(p), can: can(p) };
  if (b.op === "body") return S.poses ? { poses: S.poses } : { body: BODY };
  if (b.op === "see" && process.env.SIGHT === "1") return see(p, b);
  if (b.op === "try") return can(p).some((c) => c.toLowerCase() === String(b.move?.name).toLowerCase()) ? no("that name is taken by something everyone can do") : (b.move?.steps ?? []).every((s) => Object.entries(s.hold ?? {}).every(([k, v]) => (S.poses ? k === "pose" && poseNames().includes(v) : BODY[k]))) ? { ok: true } : no("this body can't do that");
  if (b.op === "do") {
    if (p.act?.half && p.act.id === b.id) return act(p, { ...b, what: "carry on", move: undefined }); // the one that was cut off goes on
    if (S.done[b.id]) return S.done[b.id]; // the same act, sent again
    const r = act(p, b);
    if (!r.ok) log("refused", { who: p.id, what: b.what ?? b.move?.name, why: r.why });
    S.done[b.id] = r;
    for (const k of Object.keys(S.done).slice(0, -500)) delete S.done[k];
    return r;
  }
  if (b.op === "turn") {
    const a = p.act;
    if (b.state === "on" && a?.turn !== b.turn) log("thinks", { who: p.id });
    if (a?.turn && a.turn === b.turn) { if (b.state === "on") a.heard = Date.now(); else if (b.state === "ended") { a.turn = null; } else half(p, "the turn was cut off"); }
    return { ok: true };
  }
  return { error: "what?" };
}

createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => { raw += d; }).on("end", () => {
    const send = (code, o) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (process.env.TOKEN && req.headers.authorization !== `Bearer ${process.env.TOKEN}`) return send(401, { error: "who are you?" });
    if (req.url === "/state") { tick(); return send(200, S); }
    let b; try { b = JSON.parse(raw); } catch { return send(400, { error: "not JSON" }); }
    // For the lab: something happens that nobody did.
    if (req.url === "/happens") { log("happens", { place: b.place, what: b.what }); for (const p of Object.values(S.people)) if (!b.place || p.place === b.place) p.news.push(b.what); return send(200, { ok: true }); }
    // For the lab: a stranger leaves a note where everyone sees it, or without `says` it is gone.
    if (req.url === "/note") { S.note = b.says; save(); return send(200, { ok: true }); }
    // For the lab: a visitor says something to one of them.
    if (req.url === "/visitor") { hears(S.people[b.to], { id: `v-${Date.now()}`, from: b.from, visitor: true, says: b.says }); save(); return send(200, { ok: true }); }
    // For the lab: they took too long, so the world has their body say something to the last who spoke to them.
    if (req.url === "/answered") { const p = S.people[b.who]; Object.assign(p.heard.at(-1), { answered: "town", answer: b.answer }); log("town-says", { who: b.who, says: b.answer }); return send(200, { ok: true }); }
    // For the lab: more in what `where` says to one of them, `heard` and `senses`.
    if (req.url === "/where") { (S.adds ??= {})[b.who] = b.add; return send(200, { ok: true }); }
    // For the lab: one of them is switched off, or on again.
    if (req.url === "/off") { (S.off ??= {})[b.who] = b.off === true; return send(200, { ok: true }); }
    // For the lab: whoever walks to that place finds it closed, or open again without a `why`.
    if (req.url === "/closed") { (S.closed ??= {})[b.place] = b.why; save(); return send(200, { ok: true }); }
    // For the lab: someone draws a pose.
    if (req.url === "/draw") { S.poses.push(b.pose); delete S.wishes[b.pose]; log("drawn", { what: b.pose }); save(); return send(200, { ok: true }); }
    const r = answer(b);
    save();
    send(r.error ? 404 : 200, r);
  });
}).listen(Number(process.env.PORT), "127.0.0.1");
// Where everyone is, for whoever wants to draw it.
let last = "";
setInterval(() => { tick(); const s = JSON.stringify(Object.values(S.people).map((p) => [p.id, Math.round(p.x), Math.round(p.y), p.seat ? 1 : 0, Math.round(p.cup * 100), p.act ? (p.act.half ? "half" : p.act.verb) : ""])); if (s !== last) { last = s; log("frame", { people: JSON.parse(s) }); } }, 200).unref();
