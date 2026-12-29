// Is a picture model good enough to glance for agents in a world that sends its own pictures (`see`)?
// Made-up residents only: they walk a route, and at each stop the model glances at what is in front of the
// first one, asked exactly as the plugin asks (src/glance-words.ts). The world says who is really there.
//
//   node lab/glance-world.mjs --url http://127.0.0.1:8080/agent --keys keys.json --agents moss,fern --route route.txt --out <new folder>
//        [--glance-url https://.../v1/chat/completions --model <name> [--key-env NAME] [--extra '{"max_tokens":300}']]
//        [--times 3] [--max-glances 75] [--max-cost 0.15]
//
// --keys: a JSON file with each agent's key, { "moss": "..." } or { "agents": { "moss": "..." } }.
// --route: one act on each line. "fern: go outside" is for another one of --agents, and nothing is glanced at then.
// Without --glance-url it costs nothing: it takes the pictures, and a pretend model answers.
// --out keeps the pictures and answers.json, on this computer only. Needs nothing but Node 22.18 or newer.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { PROMPT, plain, things } from "../src/glance-words.ts";

const flag = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const URL_ = flag("url"), AGENTS = (flag("agents") ?? "").split(",").filter(Boolean), GLANCE = flag("glance-url"), MODEL = flag("model"), KEY_ENV = flag("key-env");
const TIMES = Number(flag("times", 3)), MAX = Number(flag("max-glances", 75)), MAX_COST = Number(flag("max-cost", 0.15));
/** What one glance can cost at the very most, in dollars: kept free before each, and counted when the answer doesn't say. */
const MOST = 0.005;
if (!URL_ || !AGENTS.length || !flag("keys") || !flag("route") || !flag("out") || (GLANCE && !MODEL) || !(TIMES > 0) || !(MAX > 0) || !(MAX_COST > 0)) { console.error("Usage: see the top of lab/glance-world.mjs"); process.exit(2); }
if (KEY_ENV && !process.env[KEY_ENV]) { console.error(`There is nothing in the variable ${KEY_ENV}`); process.exit(2); }
const out = resolve(flag("out"));
if (existsSync(out)) { console.error(`${out} is there already. Give a new folder.`); process.exit(2); }
const file = JSON.parse(readFileSync(flag("keys"), "utf8")), keys = file.agents ?? file;
for (const a of AGENTS) if (typeof keys[a] !== "string") { console.error(`No key for ${a} in --keys`); process.exit(2); }
const route = readFileSync(flag("route"), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => { const other = AGENTS.slice(1).find((a) => l.startsWith(`${a}:`)); return other ? { agent: other, what: l.slice(other.length + 1).trim() } : { agent: AGENTS[0], what: l, look: true }; });
mkdirSync(out, { recursive: true });

const ask = async (agent, o) => {
  try { return await (await fetch(URL_, { method: "POST", redirect: "error", signal: AbortSignal.timeout(15_000), headers: { "content-type": "application/json", authorization: `Bearer ${keys[agent]}` }, body: JSON.stringify({ agent, ...o }) })).json(); } catch (e) { return { ok: false, why: String(e.message) }; }
};
const still = async (agent) => { for (let i = 0; i < 45; i++) { await sleep(1000); const w = await ask(agent, { op: "where" }); if (!w.moving) return w; } return {}; };
const T = { pictures: 0, none: 0, asked: 0, failed: 0, unreadable: 0, cost: 0, ms: [], alone: 0, invented: 0, company: 0, missed: 0, known: 0, named: 0, wrong: 0, empty: 0 }, answers = [];
const SOMEBODY = /\b(?:person|people|man|men|woman|women|boys?|girls?|someone|somebody|characters?|figures?|pedestrians?|crowd|customers?|workers?|visitors?|guests?|child|children|kids?)\b/i;
const PICTURED = /\b(?:tv|television|screen|poster|painting|picture|photo|mural|statue|mannequin|billboard|sign)s?\b/i;
/** The model's own words before anything is put right: is there somebody in them, who isn't only in a picture on a wall? */
const somebody = (a, names) => [...String(a.see ?? "").split(/(?<=[.!?])\s+/), ...(a.things ?? []).map((t) => String(t?.what ?? ""))].some((t) => !PICTURED.test(t) && (SOMEBODY.test(t) || names.some((n) => t.includes(n))));
let stopped = "";

async function glance(frames, s, stop) {
  if (T.asked >= MAX) return void (stopped = `${MAX} glances were asked for`);
  if (GLANCE && T.cost + MOST > MAX_COST) return void (stopped = `the next one could go past $${MAX_COST}`);
  T.asked++;
  const from = Date.now(); let text = "", cost = 0, why = "";
  if (!GLANCE) text = JSON.stringify({ see: s.people?.length ? "Somebody stands there." : "The place as it is.", things: [], stop: 2 });
  else try {
    const r = await fetch(GLANCE, { method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json", ...(KEY_ENV ? { authorization: `Bearer ${process.env[KEY_ENV]}` } : {}) },
      body: JSON.stringify({ max_tokens: 500, ...JSON.parse(flag("extra", "{}")), model: MODEL, messages: [{ role: "user", content: [...frames.map((f) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${f}` } })), { type: "text", text: PROMPT }] }] }) });
    const j = await r.json().catch(() => ({}));
    text = j.choices?.[0]?.message?.content ?? ""; cost = Number(j.usage?.cost) || (r.ok ? MOST : 0);
    if (!r.ok) why = `status ${r.status}`;
  } catch (e) { why = String(e.message); cost = MOST; }
  T.cost += cost;
  if (why) { T.failed++; answers.push({ stop, why }); console.log(`  ${stop}: ${why}`); if (/40[123]/.test(why)) stopped = `the model's side answered ${why}`; return; }
  T.ms.push(Date.now() - from);
  let a = null; try { a = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { /* counted below */ }
  if (!a || typeof a !== "object") { T.unreadable++; answers.push({ stop, text }); return; }
  const list = (Array.isArray(a.things) ? a.things : []).filter((t) => typeof t?.what === "string").map((t) => ({ ...t, x: Number(t.x) / 1000, y: Number(t.y) / 1000 }));
  const sees = plain(String(a.see ?? ""), s), names = [...new Set([...(s.names ?? []), ...(s.who ?? [])])], theirs = `${sees} ${things(list, s).map((t) => t.what).join(". ")}`;
  const there = s.people ?? [], raw = somebody({ see: a.see, things: list }, names), known = there.flatMap((p) => p.name ?? []), notes = [];
  if (!s.people) notes.push("the world didn't say who is in the picture");
  // Somebody can be in view with the head out of the picture: then neither counts.
  else if (!there.length && !s.who?.length && !s.strangers) { T.alone++; if (raw) { T.invented++; notes.push("INVENTED somebody"); } }
  else if (there.length) { T.company++; if (!raw) { T.missed++; notes.push("MISSED who is there"); } }
  for (const n of known) { T.known++; if (theirs.toLowerCase().includes(n.toLowerCase())) T.named++; else notes.push(`${n} not named`); }
  for (const n of names) if (!(s.who ?? []).includes(n) && !known.includes(n) && String(a.see).includes(n)) { T.wrong++; notes.push(`says ${n}, who isn't there`); }
  if (!sees) { T.empty++; notes.push("nothing left of its words"); }
  answers.push({ stop, there: there.map((p) => p.name ?? "?"), model: a, sees, notes });
  if (notes.length) console.log(`  ${stop}: ${notes.join("; ")}`);
}

let n = 0;
for (const r of route) {
  if (stopped) break;
  const did = await ask(r.agent, { op: "do", id: crypto.randomUUID(), what: r.what });
  if (!did.ok) console.log(`  "${r.what}" was refused: ${did.why ?? "no reason"}`);
  await still(r.agent);
  if (!r.look) continue;
  const stop = `stop-${String(++n).padStart(2, "0")}`, frames = []; let s = null;
  for (let i = 0; i < 3; i++) { if (i) await sleep(1000); const v = await ask(r.agent, { op: "see" }); if (v.ok && typeof v.jpeg === "string") { frames.push(v.jpeg.replace(/^data:[^,]*,/, "")); s = v; } }
  if (!s) { T.none++; console.log(`  ${stop}: no picture`); continue; }
  T.pictures++;
  writeFileSync(join(out, `${stop}.jpg`), Buffer.from(frames.at(-1), "base64"));
  for (let i = 0; i < TIMES && !stopped; i++) await glance(frames, s, stop);
}
writeFileSync(join(out, "answers.json"), JSON.stringify({ model: MODEL ?? "pretend", totals: { ...T, ms: undefined }, answers }, null, 1));
const mid = T.ms.sort((a, b) => a - b)[T.ms.length >> 1] ?? 0;
console.log(`${MODEL ?? "A pretend model"}: ${T.pictures} pictures, ${T.none} stops without one; ${T.asked} glances, ${T.failed} failed, ${T.unreadable} unreadable${stopped ? `. Stopped: ${stopped}` : ""}`);
console.log(`nobody there: ${T.alone} glances, somebody invented in ${T.invented}`);
console.log(`somebody there: ${T.company} glances, missed in ${T.missed}`);
console.log(`people they know: named ${T.named} of ${T.known} times, as the agent gets it; somebody named who isn't there: ${T.wrong}`);
console.log(`nothing left for the agent: ${T.empty}. Answer in ${(mid / 1000).toFixed(1)} s in the middle, ${((T.ms.at(-1) ?? 0) / 1000).toFixed(1)} s at most. Cost: $${T.cost.toFixed(4)}`);
console.log(`Look at the pictures with INVENTED or MISSED yourself: ${out}`);
