#!/usr/bin/env node
// Lets one made-up agent live in a real world for a few minutes: a throwaway OpenClaw, this plugin, a brain of its
// own, and the world, side by side on one computer. Nothing has to be online. Run lab/try-world.mjs first.
//
//   npm ci && npm run build
//   XANIMA_TRY_KEY=... node lab/try-living.mjs --url http://127.0.0.1:8080/agent --agent trial [--minutes 5]
//        [--openclaw <path to openclaw.mjs>] [--key-env XANIMA_TRY_KEY] [--show]
//        [--model-url https://.../v1 --model <name> [--model-key-env XANIMA_TRY_MODEL_KEY] [--max-calls 60] [--max-tokens 1000000]]
//        [--eyes [--glance-model <name that sees pictures>] [--max-glances 40]] [--max-cost 0.25 --price 0.25,1.00]
//        [--life "It's your first day here. You'd like to see what is outside."]      a line about them, so that they have a reason to go out
//        [--knows known.json]      what they know from the first day, as brain_wake know takes it: [{ kind, name, note, how, when }]
//
// Without --model it costs nothing: a pretend model goes through what the world says they can do, one thing after
// another. That shows whether everything fits together, not what somebody would make of the place. With --model a real
// one decides. It is asked at most --max-calls times, and not again once it has read --max-tokens, whatever happens.
// An answer has 1,500 tokens at most. So the most a run can cost is known before it starts. --max-cost stops it at that many
// dollars, glances included: --price is what a million tokens cost, in and out, for the dearer of the two models. What the
// model's side says a call cost counts when it says so, and before a call the most it could cost has to fit as well.
//
// With --eyes they see the place too: the world's pictures (`see`), and a small model at --model-url that says what is in
// them. Without --glance-model a pretend one says the same about every picture. The picture itself goes to that model
// and, when they look closer, to the one that decides, and to nobody else.
//
// Everything is in one new temp folder that is deleted at the end. The keys stay in this program: OpenClaw and the
// agent only get two addresses on this computer, which this program answers. The agent has no shell, files or
// browser, so it can't look up what the world is made of. What the world says, and what the agent thinks of it, is
// not printed unless --show is given.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, "..");
const flag = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; }, has = (n) => process.argv.includes(n);
const URL_ = flag("--url"), AGENT = flag("--agent"), MODEL = flag("--model"), MODEL_URL = flag("--model-url")?.replace(/\/$/, ""), SHOW = has("--show"), GLANCE = flag("--glance-model"), EYES = has("--eyes") || !!GLANCE, MAX_GLANCES = Number(flag("--max-glances", "40"));
const MINUTES = Number(flag("--minutes", "5")), MAX_CALLS = Number(flag("--max-calls", "60")), MAX_IN = Number(flag("--max-tokens", "1000000"));
const MAX_COST = Number(flag("--max-cost", "Infinity")), [PRICE_IN, PRICE_OUT] = flag("--price", "0,0").split(",").map(Number);
if (!(MAX_COST > 0) || (MAX_COST < Infinity && !(PRICE_IN > 0 && PRICE_OUT > 0))) { console.error("--max-cost needs --price <in>,<out>, in dollars for a million tokens"); process.exit(2); }
/** Dollars: spent, and what is under way at its most. */
const money = { spent: 0, open: 0 }, dollars = (i, o) => (i * PRICE_IN + o * PRICE_OUT) / 1e6, fits = (most) => money.spent + money.open + most <= MAX_COST;
const OPENCLAW = resolve(flag("--openclaw", join(REPO, "node_modules", "openclaw", "openclaw.mjs")));
if (!URL_ || !/^[a-z0-9][a-z0-9-]*$/.test(AGENT ?? "") || (MODEL && !MODEL_URL) || (MODEL_URL && !MODEL && !GLANCE) || !(MINUTES > 0) || !(MAX_CALLS > 0) || !(MAX_IN > 0) || (GLANCE && !MODEL_URL) || !(MAX_GLANCES > 0)) { console.error("Usage: see the top of lab/try-living.mjs"); process.exit(2); }
const KNOWS = has("--knows") ? JSON.parse(readFileSync(flag("--knows"), "utf8")) : [];
for (const f of [OPENCLAW, join(REPO, "dist", "index.js")]) if (!existsSync(f)) { console.error(`${f} is missing. Run npm ci && npm run build first.`); process.exit(2); }
// Node's own fetch only takes the computer's way out to the internet when it is told to at the start.
if (MODEL_URL && (process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== "1") {
  const local = [process.env.NO_PROXY ?? process.env.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1", NO_PROXY: local, no_proxy: local } }).status ?? 1);
}
const KEY = process.env[flag("--key-env", "XANIMA_TRY_KEY")], MODEL_KEY = process.env[flag("--model-key-env", "XANIMA_TRY_MODEL_KEY")];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (secs, f) => { for (const end = Date.now() + secs * 1000; Date.now() < end; await sleep(250)) { const v = await f(); if (v) return v; } return null; };
const body = async (q) => { const all = []; for await (const c of q) all.push(c); return Buffer.concat(all).toString("utf8"); };
const listen = (f) => new Promise((ok) => { const s = createServer((q, r) => void f(q, r).catch(() => { if (!r.headersSent) r.writeHead(502); r.end(); })); s.listen(0, "127.0.0.1", () => ok(s)); });
const tell = (what) => { if (SHOW) console.log(what); };

// ─── the world, asked through here: its key stays here, and it is counted what came of it ───
const ops = {}, acts = { did: 0, no: 0, idle: 0 }, seenIds = new Set(), looks = [];
const eyes = { pictures: 0, who: 0, glances: 0, bad: 0, cost: 0, told: 0, why: new Set() };
/** What was said to them, when they said something, and what the world refused. */
const said = new Map(), talk = [], refused = [];
let strangers = 0;
const door = await listen(async (q, r) => {
  const text = await body(q), b = JSON.parse(text), t = Date.now(), o = (ops[b.op] ??= { n: 0, bad: 0, slow: 0, why: new Set() });
  o.n++;
  let status = 502, out = "{}";
  try {
    const a = await fetch(URL_, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/json", ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) }, body: text });
    status = a.status; out = await a.text();
    if (!a.ok) { o.bad++; o.why.add(`status ${status}`); }
  } catch (e) { o.bad++; o.why.add(e.name === "TimeoutError" ? "no answer" : "not reached"); }
  o.slow = Math.max(o.slow, Date.now() - t);
  let j = null; try { j = JSON.parse(out); } catch { /* the plugin says so */ }
  if (Array.isArray(j?.visitors) && j.visitors.length) strangers++;
  if (b.op === "see" && typeof j?.jpeg === "string") { eyes.pictures++; if (Array.isArray(j.who)) eyes.who++; }
  if (b.op === "where") for (const h of j?.heard ?? j?.senses?.heard ?? []) if (h?.id !== undefined && h.toYou !== false && !said.has(h.id)) { said.set(h.id, { at: Date.now(), from: String(h.from ?? "").toLowerCase() }); tell(`  << ${h.from ?? "somebody"}: ${h.says}`); }
  if (b.op === "look" && j) looks.push(out.length);
  if (b.op === "do" && !seenIds.has(b.id)) { seenIds.add(b.id); acts[j?.ok !== true ? "no" : j.changed === false ? "idle" : "did"]++; tell(`  ${b.what ?? b.move?.name}: ${j?.did ?? j?.why}`); if (j?.ok === true && /^(?:say|tell|answer|ask|reply|whisper|shout)\b/i.test(b.what ?? "")) talk.push({ at: Date.now(), what: b.what.toLowerCase(), did: String(j.did ?? "").toLowerCase() }); if (j?.ok !== true) refused.push(String(b.what ?? "a move").split(/\s+/).slice(0, 2).join(" ")); }
  r.writeHead(status, { "content-type": "application/json" }).end(out);
});

// ─── the model: a real one through here, or a pretend one that is here ───
const sizes = [], model = { calls: 0, refused: 0, bad: 0, open: 0, in: 0, cached: 0, out: 0, cost: 0, scenes: 0, leaks: 0, called: {}, tools: new Set(), why: new Set() }, done = new Map();
const words = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("\n"));
/** What the pretend one does: whatever is on the list and was done least. Somebody who speaks to it gets an answer out loud.
 *  `--also "go outside; sit down"` puts more on its list, for what the world understands and does not say. */
const ALSO = (flag("--also", "")).split(";").map((x) => x.trim()).filter(Boolean);
let turns = 0;
function pretend(messages) {
  const list = /Here you can: (.+)\./.exec(messages.filter((m) => m.role === "user").map(words).findLast((t) => t.includes("Here you can: ")) ?? "")?.[1]?.split("; ") ?? [];
  if (messages.at(-1)?.role === "tool") return "There.";
  if (/ says to you: "/.test(words(messages.findLast((m) => m.role === "user" && !words(m).startsWith("OpenClaw runtime context")) ?? {}))) return '"Hello! I just got here."';
  // What it has just read about a tool of its own it does once, one act after the other.
  for (const [, how] of messages.filter((m) => m.role === "user").map(words).join("\n").matchAll(/ is yours to use\..*How you use it: (.+)\./g)) {
    const next = how.split(", then ").find((x) => !done.has(x));
    if (next) { done.set(next, 1); return `All right.\nDO: ${next}`; }
  }
  list.unshift(...ALSO);
  const pick = list.sort((a, b) => (done.get(a) ?? 0) - (done.get(b) ?? 0))[0];
  if (!pick) return "I'll let it pass.";
  done.set(pick, (done.get(pick) ?? 0) + 1);
  // Now and then with the tool, the way they do it in a chat.
  return ++turns % 3 === 0 ? { do: pick, because: "I want to know this place" } : `All right.\nDO: ${pick}, because I want to know this place`;
}
/** The small model that says what is in a picture. */
const sight = await listen(async (q, r) => {
  const b = JSON.parse(await body(q)), answer = (status, j) => void r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(j));
  const top = GLANCE ? dollars(6000, 500) : 0;
  if (eyes.glances >= MAX_GLANCES || !fits(top)) return answer(400, { error: { message: "the trial has no glances left" } });
  eyes.glances++;
  if (!GLANCE) return answer(200, { choices: [{ message: { content: JSON.stringify({ see: "The place as it is.", things: [{ what: "the ground", x: 500, y: 800 }], stop: 2 }) } }] });
  money.open += top;
  const a = await fetch(`${MODEL_URL}/chat/completions`, { method: "POST", redirect: "error", headers: { "content-type": "application/json", ...(MODEL_KEY ? { authorization: `Bearer ${MODEL_KEY}` } : {}) }, body: JSON.stringify({ ...b, max_tokens: 500, model: GLANCE }) }), j = await a.json().catch(() => ({}));
  if (!a.ok) { eyes.bad++; eyes.why.add(`status ${a.status}`); }
  eyes.cost += Number(j.usage?.cost ?? 0) || 0;
  money.open -= top; money.spent += Number(j.usage?.cost) || (a.ok ? top : 0);
  tell(`  their eyes: ${j.choices?.[0]?.message?.content ?? ""}`);
  answer(a.status, j);
});
/** Without the pictures: how long one is in letters says nothing about what it costs. */
const PICTURE = /data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+/g, PICTURE_TOKENS = 1500;
const mind = await listen(async (q, r) => {
  const text = await body(q);
  if (!q.url.endsWith("/chat/completions")) return void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "trial", object: "model" }] }));
  const b = JSON.parse(text);
  for (const t of b.tools ?? []) model.tools.add(t.function?.name);
  if (b.messages.some((m) => m.role === "user" && words(m).includes("Here you can: "))) model.scenes++;
  const plain = text.replace(PICTURE, ""), most = Math.ceil(plain.length / 3) + (text.match(PICTURE)?.length ?? 0) * PICTURE_TOKENS;
  if ([KEY, MODEL_KEY].some((k) => k && plain.includes(k))) model.leaks++; // not in the pictures: a short key turns up in their letters by chance
  // Counted before it is sent too: about three characters a token at the least.
  if (model.calls >= MAX_CALLS || (MODEL && (model.in + model.open + most > MAX_IN || !fits(dollars(most, 1500))))) { model.refused++; return void r.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"the trial is over","type":"invalid_request_error"}}'); }
  model.calls++;
  if (b.messages.some((m) => m.role === "user" && /with your own eyes|before your eyes|your eyes are open/i.test(words(m)))) eyes.told++; // not in the tools: brain_look says it too
  sizes.push({ all: plain.length, base: JSON.stringify(b.tools ?? []).length + b.messages.filter((m) => m.role === "system").reduce((n, m) => n + words(m).length, 0) });
  if (!MODEL) {
    r.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (o) => r.write(`data: ${JSON.stringify({ id: "p", object: "chat.completion.chunk", created: 1, model: "trial", ...o })}\n\n`);
    model.in += Math.round(text.length / 4);
    const a = pretend(b.messages), tool = typeof a !== "string";
    chunk({ choices: [{ index: 0, delta: { role: "assistant", ...(tool ? { tool_calls: [{ index: 0, id: `call_${model.calls}`, type: "function", function: { name: "brain_do", arguments: JSON.stringify(a) } }] } : { content: a }) }, finish_reason: null }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }] });
    return void r.end("data: [DONE]\n\n");
  }
  const guess = most;
  model.open += guess; money.open += dollars(guess, 1500);
  const { max_completion_tokens: _a, max_tokens: _b, ...ask } = b;
  const a = await fetch(`${MODEL_URL}/chat/completions`, { method: "POST", redirect: "error", headers: { "content-type": "application/json", ...(MODEL_KEY ? { authorization: `Bearer ${MODEL_KEY}` } : {}) }, body: JSON.stringify({ ...ask, max_tokens: 1500, model: MODEL, ...(b.stream ? { stream_options: { include_usage: true } } : {}) }) });
  if (!a.ok) { model.bad++; model.why.add(`status ${a.status}`); }
  r.writeHead(a.status, { "content-type": a.headers.get("content-type") ?? "application/json" });
  let all = "";
  const read = new TextDecoder();
  for await (const c of a.body ?? []) { all += read.decode(c, { stream: true }); r.write(c); }
  r.end();
  const used = [...all.matchAll(/"usage":\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g)].at(-1);
  model.open -= guess; money.open -= dollars(guess, 1500);
  const bill = used ? JSON.parse(used[1]) : null;
  money.spent += Number(bill?.cost) || (bill ? dollars(bill.prompt_tokens ?? guess, bill.completion_tokens ?? 1500) : a.ok ? dollars(guess, 1500) : 0);
  if (!used) model.in += guess; // unknown: the most it can have been
  if (used) { const u = JSON.parse(used[1]); model.in += u.prompt_tokens ?? 0; model.out += u.completion_tokens ?? 0; model.cached += u.prompt_tokens_details?.cached_tokens ?? 0; model.cost += Number(u.cost ?? 0) || 0; }
  for (const [, name] of all.matchAll(/"name":\s*"([a-z_]{3,40})"/g)) model.called[name] = (model.called[name] ?? 0) + 1;
  tell(`  they say: ${[...all.matchAll(/"content":("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1])).join("")}`);
});

// ─── a throwaway OpenClaw with one made-up agent ───
const root = mkdtempSync(join(tmpdir(), "xanima-trial-")), state = join(root, ".openclaw-xanimatrial"), brains = join(root, "brains"), plugin = join(root, "plugin");
const spare = await listen(async () => {}), gw = spare.address().port;
await new Promise((ok) => spare.close(ok));
const ws = join(root, "ws", AGENT);
for (const d of [state, brains, plugin, ws]) mkdirSync(d, { recursive: true });
// Somebody short instead of OpenClaw's starter files, which are 20,000 characters about being an office assistant and get read again at every call.
for (const [f, text] of Object.entries({
  "AGENTS.md": `This is your own life. Nobody gives you tasks here. Do what you feel like, or nothing.\n${flag("--life", "")}\n`,
  "SOUL.md": "Curious, friendly, a bit shy at first. You say little and mean it.\n", "IDENTITY.md": `- **Name:** ${AGENT}\n`, "USER.md": "Nobody looks over your shoulder.\n",
})) writeFileSync(join(ws, f), text);
for (const f of ["dist", "openclaw.plugin.json", "package.json", "brain-docs"]) cpSync(join(REPO, f), join(plugin, f), { recursive: true });
symlinkSync(join(REPO, "node_modules"), join(plugin, "node_modules"), "junction");
const env = Object.fromEntries(Object.entries({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, HOME: root, USERPROFILE: root, DO_NOT_TRACK: "1", XANIMA_DATA_DIR: brains, OLLAMA_BASE_URL: "http://127.0.0.1:9" }).filter(([, v]) => v !== undefined));
const at = (s, path = "") => `http://127.0.0.1:${s.address().port}${path}`, version = spawnSync(process.execPath, [OPENCLAW, "--version"], { env, encoding: "utf8" }).stdout.trim();
const [year, month] = (/(\d{4})\.(\d+)/.exec(version) ?? []).slice(1).map(Number);
writeFileSync(join(state, "openclaw.json"), JSON.stringify({
  update: { checkOnStart: false },
  gateway: { mode: "local", port: gw, bind: "loopback", auth: { mode: "token", token: "trial-only" } },
  models: { mode: "replace", providers: { trial: { baseUrl: at(mind, "/v1"), apiKey: "none", api: "openai-completions", models: [{ id: "trial", name: "trial", contextWindow: 128000, maxTokens: 4096, input: EYES && MODEL ? ["text", "image"] : ["text"], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } },
  tools: { deny: ["group:runtime", "group:fs", "group:web", "group:ui", "group:automation", "group:nodes"] },
  agents: { ownership: "explicit", defaults: { model: "trial/trial", workspace: join(root, "ws"), skipBootstrap: true, skills: [], ...(year * 12 + month < 2026 * 12 + 12 ? { heartbeat: { every: "0m" } } : {}) }, entries: { [AGENT]: { workspace: ws } } },
  plugins: { allow: ["xanima"], load: { paths: [plugin] }, entries: { xanima: { enabled: true, hooks: { allowConversationAccess: true }, config: {
    agents: [AGENT], consolidationCronEnabled: false,
    // An hour of need goes by in a second, so a few minutes hold as many turns of their own as a day or two.
    innerLife: { needRates: { social: 3600, fun: 3600, inspiration: 3600, autonomy: 3600, competence: 3600, relatedness: 3600 }, selfWake: { enabled: true, unlimited: [AGENT], together: false, pulseSeconds: 2, restMinutes: 0.2, sameWantHours: 0.01, quietMinutes: 0, world: { url: at(door) }, ...(EYES ? { eyes: { glance: { url: at(sight, "/v1/chat/completions"), model: "sight" }, everySeconds: 3 } } : {}) } },
  } } } },
}, null, 2));
// In a process of its own, so that nothing here holds the brain open.
if (KNOWS.length) {
  const teach = 'const c = await import("xanima-core"); console.log(c.learn(process.argv[1], { innerLife: { selfWake: { enabled: true } } }, JSON.parse(process.argv[2])));';
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", teach, AGENT, JSON.stringify(KNOWS)], { cwd: REPO, env, encoding: "utf8" });
  if (Number(r.stdout) !== KNOWS.length) { console.error(`--knows: ${r.stdout.trim() || "nothing"} of ${KNOWS.length} made sense. ${r.stderr.slice(-500)}`); process.exit(2); }
}
let g = null, wakes = [];
const stop = () => { if (g && g.exitCode === null && !g.signalCode) g.kill("SIGKILL"); };
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { stop(); rmSync(root, { recursive: true, force: true }); process.exit(1); });
let out = "", started = false;
try {
  g = spawn(process.execPath, [OPENCLAW, "--profile", "xanimatrial", "gateway", "--port", String(gw)], { cwd: root, env });
  for (const s of [g.stdout, g.stderr]) s.on("data", (d) => { out = (out + d).slice(-20_000); });
  started = !!await until(90, () => g.exitCode !== null || /"op":"gateway_start","outcome":"ready"/.test(out)) && g.exitCode === null;
  if (started) {
    console.log(`${version}. ${AGENT} lives there for ${MINUTES} minute${MINUTES === 1 ? "" : "s"}, with ${MODEL ? `the model ${MODEL}` : "a pretend model"}.`);
    await until(MINUTES * 60, () => g.exitCode !== null || model.refused > 0);
    const { default: Database } = await import("better-sqlite3"), db = new Database(join(brains, AGENT, "brain.db"), { readonly: true });
    try { wakes = db.prepare("SELECT status, error FROM inner_wakes ORDER BY at").all(); } finally { db.close(); }
  }
} finally { stop(); door.close(); mind.close(); sight.close(); sight.closeAllConnections(); door.closeAllConnections(); mind.closeAllConnections(); await sleep(500); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
if (!started) { console.error(`OpenClaw did not start:\n${out.slice(-3000)}`); process.exit(1); }

const results = [], check = (ok, name, note) => { results.push(ok); console.log(`${ok ? "ok   " : "WRONG"}  ${name}: ${note}`); };
const n = (s) => wakes.filter((w) => w.status === s).length, bad = Object.entries(ops).filter(([, o]) => o.bad), failed = model.refused ? 0 : n("failed"); // the last ones fail when the calls are used up
check(wakes.length > 0, "they wake by themselves", `${wakes.length} times, ${n("acted")} acted, ${n("passed")} let it pass, ${n("failed")} failed`);
check(model.scenes > 0, "the world is in front of them", `in ${model.scenes} of ${model.calls + model.refused} questions to the model`);
check(acts.did > 0, "they do things there", `${acts.did} done, ${acts.idle} where nothing came of it, ${acts.no} refused`);
check(!failed, "no turn failed", failed ? `${failed} did` : model.refused ? "not counted: the calls were used up" : "none");
check(!bad.length, "the world always answered", bad.length ? bad.map(([op, o]) => `${op}: ${o.bad} of ${o.n} (${[...o.why].join(", ")})`).join("; ") : Object.entries(ops).map(([op, o]) => `${op} ${o.n} times, ${o.slow} ms at most`).join("; "));
check(!model.leaks, "no key reached the model", model.leaks ? `${model.leaks} times one did` : "none");
const loose = [...model.tools].filter((t) => /^(exec|bash|process|read|write|edit|apply_patch|browser|web_|code_execution)/.test(t ?? ""));
check(!loose.length, "no shell, files or browser", loose.length ? loose.join(", ") : `${model.tools.size} tools, none of those`);
if (EYES) {
  check(eyes.pictures > 0, "the world gives them pictures", `${eyes.pictures}${eyes.pictures ? `, ${eyes.who} of them with who can be in view` : ""}`);
  check(eyes.told > 0 && !eyes.bad, "they see it", `in ${eyes.told} of ${model.calls} questions to the model there was what they see; ${eyes.glances} glances${GLANCE ? ` by ${GLANCE}` : " by a pretend one"}${eyes.bad ? `, ${eyes.bad} failed (${[...eyes.why].join(", ")})` : ""}${eyes.cost ? `, $${eyes.cost.toFixed(4)}` : ""}`);
}
if (model.bad) check(false, "the model answered", `${model.bad} times not (${[...model.why].join(", ")})`);
if (said.size) {
  const waits = [...said.values()].map((h) => talk.find((x) => x.at > h.at && x.what.includes(h.from))?.at - h.at).filter((x) => x >= 0);
  console.log(`       said to them: ${said.size} times; they said something back to ${waits.length} of them${waits.length ? `, ${Math.round(Math.max(...waits) / 1000)} s later at most` : ""}`);
}
if (refused.length) console.log(`       refused, by how it began: ${[...new Set(refused)].join(", ")}`);
if (MAX_COST < Infinity) console.log(`       money: $${money.spent.toFixed(4)} of $${MAX_COST} at most`);
console.log(`       strangers' words: in ${strangers} answers of the world`);
console.log(`       model: ${model.calls} calls, ${MODEL ? "" : "about "}${model.in} tokens in${model.cached ? ` (${model.cached} of them from a cache)` : ""}, ${model.out} out${MODEL ? (model.cost ? `, $${model.cost.toFixed(4)} as the model's side counts it` : "") : ". A pretend one, so it cost nothing"}`);
if (Object.keys(model.called).length) console.log(`       tools they used: ${Object.entries(model.called).map(([t, n]) => `${t} ${n}`).join(", ")}`);
if (looks.length) console.log(`       what the world says when they look: about ${Math.round(looks.reduce((a, x) => a + x, 0) / looks.length)} characters, ${Math.max(...looks)} at most`);
const k = (n) => `${(n / 4000).toFixed(1)}k`;
if (sizes.length) console.log(`       one call: about ${k(sizes[0].all)} tokens at first and ${k(sizes.at(-1).all)} at the end, ${k(sizes.at(-1).base)} of that OpenClaw's own words and tools (counted as four characters each)`);
process.exit(results.every(Boolean) ? 0 : 1);
