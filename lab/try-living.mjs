#!/usr/bin/env node
// Lets one made-up agent live in a real world for a few minutes: a throwaway OpenClaw, this plugin, a brain of its
// own, and the world, side by side on one computer. Nothing has to be online. Run lab/try-world.mjs first.
//
//   npm ci && npm run build
//   XANIMA_TRY_KEY=... node lab/try-living.mjs --url http://127.0.0.1:8080/agent --agent trial [--minutes 5]
//        [--openclaw <path to openclaw.mjs>] [--key-env XANIMA_TRY_KEY] [--show]
//        [--model-url https://.../v1 --model <name> [--model-key-env XANIMA_TRY_MODEL_KEY] [--max-calls 60]]
//
// Without --model it costs nothing: a pretend model goes through what the world says they can do, one thing after
// another. That shows whether everything fits together, not what somebody would make of the place. With --model a real
// one decides. It is asked at most --max-calls times, whatever happens.
//
// Everything is in one new temp folder that is deleted at the end. The keys stay in this program: OpenClaw and the
// agent only get two addresses on this computer, which this program answers. The agent has no shell, files or
// browser, so it can't look up what the world is made of. What the world says, and what the agent thinks of it, is
// not printed unless --show is given.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, "..");
const flag = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; }, has = (n) => process.argv.includes(n);
const URL_ = flag("--url"), AGENT = flag("--agent"), MODEL = flag("--model"), MODEL_URL = flag("--model-url")?.replace(/\/$/, ""), SHOW = has("--show");
const MINUTES = Number(flag("--minutes", "5")), MAX_CALLS = Number(flag("--max-calls", "60"));
const OPENCLAW = resolve(flag("--openclaw", join(REPO, "node_modules", "openclaw", "openclaw.mjs")));
if (!URL_ || !/^[a-z0-9][a-z0-9-]*$/.test(AGENT ?? "") || !!MODEL !== !!MODEL_URL || !(MINUTES > 0) || !(MAX_CALLS > 0)) { console.error("Usage: see the top of lab/try-living.mjs"); process.exit(2); }
for (const f of [OPENCLAW, join(REPO, "dist", "index.js")]) if (!existsSync(f)) { console.error(`${f} is missing. Run npm ci && npm run build first.`); process.exit(2); }
// Node's own fetch only takes the computer's way out to the internet when it is told to at the start.
if (MODEL && (process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== "1") {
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
const ops = {}, acts = { did: 0, no: 0, idle: 0 }, seenIds = new Set();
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
  if (b.op === "do" && !seenIds.has(b.id)) { seenIds.add(b.id); acts[j?.ok !== true ? "no" : j.changed === false ? "idle" : "did"]++; tell(`  ${b.what ?? b.move?.name}: ${j?.did ?? j?.why}`); }
  r.writeHead(status, { "content-type": "application/json" }).end(out);
});

// ─── the model: a real one through here, or a pretend one that is here ───
const model = { calls: 0, refused: 0, bad: 0, in: 0, cached: 0, out: 0, scenes: 0, leaks: 0, tools: new Set(), why: new Set() }, done = new Map();
const words = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("\n"));
/** What the pretend one does: whatever is on the list and was done least. */
function pretend(messages) {
  const list = /Here you can: (.+)\./.exec(messages.filter((m) => m.role === "user").map(words).findLast((t) => t.includes("Here you can: ")) ?? "")?.[1]?.split("; ") ?? [];
  const pick = list.sort((a, b) => (done.get(a) ?? 0) - (done.get(b) ?? 0))[0];
  if (!pick) return "I'll let it pass.";
  done.set(pick, (done.get(pick) ?? 0) + 1);
  return `All right.\nDO: ${pick}, because I want to know this place`;
}
const mind = await listen(async (q, r) => {
  const text = await body(q);
  if (!q.url.endsWith("/chat/completions")) return void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [{ id: "trial", object: "model" }] }));
  const b = JSON.parse(text);
  for (const t of b.tools ?? []) model.tools.add(t.function?.name);
  if ([KEY, MODEL_KEY].some((k) => k && text.includes(k))) model.leaks++;
  if (b.messages.some((m) => m.role === "user" && words(m).includes("Here you can: "))) model.scenes++;
  if (model.calls >= MAX_CALLS) { model.refused++; return void r.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"the trial is over","type":"invalid_request_error"}}'); }
  model.calls++;
  if (!MODEL) {
    r.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (o) => r.write(`data: ${JSON.stringify({ id: "p", object: "chat.completion.chunk", created: 1, model: "trial", ...o })}\n\n`);
    model.in += Math.round(text.length / 4);
    chunk({ choices: [{ index: 0, delta: { role: "assistant", content: pretend(b.messages) }, finish_reason: null }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    return void r.end("data: [DONE]\n\n");
  }
  const a = await fetch(`${MODEL_URL}/chat/completions`, { method: "POST", redirect: "error", headers: { "content-type": "application/json", ...(MODEL_KEY ? { authorization: `Bearer ${MODEL_KEY}` } : {}) }, body: JSON.stringify({ ...b, model: MODEL, ...(b.stream ? { stream_options: { include_usage: true } } : {}) }) });
  if (!a.ok) { model.bad++; model.why.add(`status ${a.status}`); }
  r.writeHead(a.status, { "content-type": a.headers.get("content-type") ?? "application/json" });
  let all = "";
  const read = new TextDecoder();
  for await (const c of a.body ?? []) { all += read.decode(c, { stream: true }); r.write(c); }
  r.end();
  const used = [...all.matchAll(/"usage":\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g)].at(-1);
  if (used) { const u = JSON.parse(used[1]); model.in += u.prompt_tokens ?? 0; model.out += u.completion_tokens ?? 0; model.cached += u.prompt_tokens_details?.cached_tokens ?? 0; }
  tell(`  they say: ${[...all.matchAll(/"content":("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1])).join("")}`);
});

// ─── a throwaway OpenClaw with one made-up agent ───
const root = mkdtempSync(join(tmpdir(), "xanima-trial-")), state = join(root, ".openclaw-xanimatrial"), brains = join(root, "brains"), plugin = join(root, "plugin");
const spare = await listen(async () => {}), gw = spare.address().port;
await new Promise((ok) => spare.close(ok));
for (const d of [state, brains, plugin]) mkdirSync(d, { recursive: true });
for (const f of ["dist", "openclaw.plugin.json", "package.json", "brain-docs"]) cpSync(join(REPO, f), join(plugin, f), { recursive: true });
symlinkSync(join(REPO, "node_modules"), join(plugin, "node_modules"), "junction");
const env = Object.fromEntries(Object.entries({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, HOME: root, USERPROFILE: root, DO_NOT_TRACK: "1", XANIMA_DATA_DIR: brains, OLLAMA_BASE_URL: "http://127.0.0.1:9" }).filter(([, v]) => v !== undefined));
const at = (s, path = "") => `http://127.0.0.1:${s.address().port}${path}`, version = spawnSync(process.execPath, [OPENCLAW, "--version"], { env, encoding: "utf8" }).stdout.trim();
const [year, month] = (/(\d{4})\.(\d+)/.exec(version) ?? []).slice(1).map(Number);
writeFileSync(join(state, "openclaw.json"), JSON.stringify({
  update: { checkOnStart: false },
  gateway: { mode: "local", port: gw, bind: "loopback", auth: { mode: "token", token: "trial-only" } },
  models: { mode: "replace", providers: { trial: { baseUrl: at(mind, "/v1"), apiKey: "none", api: "openai-completions", models: [{ id: "trial", name: "trial", contextWindow: 128000, maxTokens: 4096, input: ["text"], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } },
  tools: { deny: ["group:runtime", "group:fs", "group:web", "group:ui", "group:automation", "group:nodes"] },
  agents: { ownership: "explicit", defaults: { model: "trial/trial", workspace: join(root, "ws"), ...(year * 12 + month < 2026 * 12 + 12 ? { heartbeat: { every: "0m" } } : {}) }, entries: { [AGENT]: { workspace: join(root, "ws", AGENT) } } },
  plugins: { allow: ["xanima"], load: { paths: [plugin] }, entries: { xanima: { enabled: true, hooks: { allowConversationAccess: true }, config: {
    agents: [AGENT], consolidationCronEnabled: false,
    // An hour of need goes by in a second, so a few minutes hold as many turns of their own as a day or two.
    innerLife: { needRates: { social: 3600, fun: 3600, inspiration: 3600, autonomy: 3600, competence: 3600, relatedness: 3600 }, selfWake: { enabled: true, unlimited: [AGENT], together: false, pulseSeconds: 2, restMinutes: 0.2, sameWantHours: 0.01, quietMinutes: 0, world: { url: at(door) } } },
  } } } },
}, null, 2));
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
} finally { stop(); door.close(); mind.close(); door.closeAllConnections(); mind.closeAllConnections(); await sleep(500); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }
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
if (model.bad) check(false, "the model answered", `${model.bad} times not (${[...model.why].join(", ")})`);
console.log(`       strangers' words: in ${strangers} answers of the world`);
console.log(`       model: ${model.calls} calls, ${MODEL ? "" : "about "}${model.in} tokens in${model.cached ? ` (${model.cached} of them from a cache)` : ""}, ${model.out} out${MODEL ? "" : ". A pretend one, so it cost nothing"}`);
process.exit(results.every(Boolean) ? 0 : 1);
