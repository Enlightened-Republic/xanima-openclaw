#!/usr/bin/env node
// Try self-waking in a real OpenClaw gateway without going near a real agent.
//
//   npm run build && node lab/self-wake-lab.mjs [--openclaw <path to openclaw.mjs>] [--keep] [--only failures]
//
// Everything lives in one new temp folder: its own HOME, OpenClaw profile, port, token and
// brains, two throwaway citizens, no channels, and a pretend model on localhost. Time runs
// fast because their needs drain fast (innerLife.needRates), not because a clock is faked.
// It checks the plan's "works when" list and prints what each citizen woke for.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, "..");
const flag = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const OPENCLAW = resolve(flag("--openclaw") ?? join(REPO, "node_modules", "openclaw", "openclaw.mjs"));
const AGENTS = ["labmoss", "labfern"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const port = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
/** What a real install's brains look like from outside, to show the lab left them alone. */
const REAL = [".xanima", ".sharpwave", ".openclaw"].map((d) => join(homedir(), d));
const fingerprint = () => JSON.stringify(REAL.map((d) => (existsSync(d) ? readdirSync(d).sort() : null)));

const root = mkdtempSync(join(tmpdir(), "xanima-lab-")), brains = join(root, "brains"), state = join(root, ".openclaw-xanimalab"), modelLog = join(root, "model.log");
for (const d of [brains, state, join(root, "plugin")]) mkdirSync(d, { recursive: true });
for (const f of ["dist", "openclaw.plugin.json", "package.json", "brain-docs"]) cpSync(join(REPO, f), join(root, "plugin", f), { recursive: true });
symlinkSync(join(REPO, "node_modules"), join(root, "plugin", "node_modules"), "junction");
writeFileSync(modelLog, "");

const [gw, mp] = [await port(), await port()];
const FAST = 3600; // one real second is an hour of need
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, HOME: root, USERPROFILE: root, DO_NOT_TRACK: "1", XANIMA_DATA_DIR: brains, OLLAMA_BASE_URL: "http://127.0.0.1:9", MODEL_LOG: modelLog, PORT: String(mp) };
for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
const VERSION = spawnSync(process.execPath, [OPENCLAW, "--version"], { env, encoding: "utf8" }).stdout.trim();
const [year, month] = (/(\d{4})\.(\d+)/.exec(VERSION) ?? []).slice(1).map(Number);
/** Heartbeats off where they exist. 2026.12 dropped them, and refuses a config that still has the key. */
const NO_HEARTBEAT = year * 12 + month < 2026 * 12 + 12 ? { heartbeat: { every: "0m" } } : {};
const config = (selfWake) => ({
  update: { checkOnStart: false },
  gateway: { mode: "local", port: gw, bind: "loopback", auth: { mode: "token", token: "lab-only" } },
  models: { mode: "replace", providers: { lab: { baseUrl: `http://127.0.0.1:${mp}/v1`, apiKey: "pretend", api: "openai-completions", models: [{ id: "pretend", name: "pretend", contextWindow: 128000, maxTokens: 4096, input: ["text"], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] } } },
  agents: { ownership: "explicit", defaults: { model: "lab/pretend", workspace: join(root, "ws"), ...NO_HEARTBEAT }, entries: Object.fromEntries(AGENTS.map((a) => [a, { workspace: join(root, "ws", a) }])) },
  plugins: { allow: ["xanima"], load: { paths: [join(root, "plugin")] }, entries: { xanima: { enabled: true, hooks: { allowConversationAccess: true }, config: {
    agents: AGENTS, consolidationCronEnabled: false,
    ...(selfWake ? { innerLife: {
      traitsByAgent: { labmoss: ["social", "warm"], labfern: ["curious", "restless"] },
      needRates: Object.fromEntries(["social", "fun", "inspiration", "autonomy", "competence", "relatedness"].map((n) => [n, FAST])),
      selfWake: { pulseSeconds: 1, restMinutes: 0.05, sameWantHours: 0.0025, quietMinutes: 0, ...selfWake },
    } } : {}),
  } } } },
});
const file = join(state, "openclaw.json"), save = (c) => writeFileSync(file, JSON.stringify(c, null, 2));
const oc = (...a) => [OPENCLAW, "--profile", "xanimalab", ...a];

const kids = new Set();
// Stopped by hand: leave no gateway behind. A gentle stop can wait on a running turn.
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { for (const k of kids) k.kill("SIGKILL"); process.exit(1); });
const start = (args, extra = {}) => { const k = spawn(process.execPath, args, { cwd: root, env: { ...env, ...extra } }); k.out = ""; for (const s of [k.stdout, k.stderr]) s.on("data", (d) => { k.out += d; }); kids.add(k); k.on("exit", () => kids.delete(k)); return k; };
const stop = async (k) => { if (k.exitCode !== null || k.signalCode) return; const gone = new Promise((r) => k.on("exit", r)); k.kill(); await Promise.race([gone, sleep(20_000).then(() => k.kill("SIGKILL"))]); };
const until = async (what, secs, f) => { for (const end = Date.now() + secs * 1000; Date.now() < end;) { const v = await f(); if (v) return v; await sleep(250); } return null; };
const gateway = async (selfWake, extra) => {
  save(config(selfWake));
  const g = start(oc("gateway", "--port", String(gw)), extra);
  if (!await until("ready", 60, () => /"op":"gateway_start","outcome":"ready"/.test(g.out) || g.exitCode !== null) || g.exitCode !== null) throw new Error(`the lab gateway did not start:\n${g.out.slice(-3000)}`);
  return g;
};
const sql = (agent, q) => { const f = join(brains, agent, "brain.db"); if (!existsSync(f)) return []; const db = new Database(f, { readonly: true }); try { return db.prepare(q).all(); } catch { return []; } finally { db.close(); } };
const wakes = (a) => sql(a, "SELECT * FROM inner_wakes ORDER BY at");
const asked = () => readFileSync(modelLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
/** One call to the lab gateway, the way a chat window makes it. */
const call = (method, params) => { const r = spawnSync(process.execPath, oc("gateway", "call", method, "--params", JSON.stringify(params), "--url", `ws://127.0.0.1:${gw}`, "--token", "lab-only", "--json"), { cwd: root, env, encoding: "utf8", timeout: 60_000 }); return `${r.stdout}\n${r.stderr}`; };
/** Send a chat message as the owner and return what the conversation holds afterwards. */
const chat = async (agent, message) => { const sessionKey = `agent:${agent}:main`, sent = call("chat.send", { sessionKey, message, idempotencyKey: randomUUID() }); let seen = ""; await until("a reply", 20, () => /(Stopped|Started): /.test(seen = call("chat.history", { sessionKey, limit: 2 }))); return `${sent}\n${seen}`; };

const results = [];
const check = (name, ok, note = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${note ? `\n      ${note}` : ""}`); };
const before = fingerprint();
const model = start([join(HERE, "pretend-model.mjs")]);
try {
  console.log(`${VERSION} · lab folder ${root}\n`);

  let g, w = null, calls = [], t0 = 0;
  if (flag("--only") !== "failures") {
  g = await gateway(null);
  await sleep(6000);
  check("off by default: nobody wakes and no model is called", asked().length === 0 && AGENTS.every((a) => wakes(a).length === 0));
  await stop(g);

  g = await gateway({ enabled: true, unlimited: AGENTS });
  t0 = Date.now();
  await until("wakes", 45, () => AGENTS.every((a) => wakes(a).filter((w) => w.status !== "started").length >= 3));
  w = Object.fromEntries(AGENTS.map((a) => [a, wakes(a)]));
  calls = asked();
  check("a citizen wakes with no heartbeat and no message", w.labmoss.length > 0 && calls.length > 0 && calls.every((c) => c.own), `${calls.length} turns, every one started by the citizen`);
  check("different traits: different first reason, at a different time", w.labmoss[0]?.reason !== w.labfern[0]?.reason && w.labmoss[0]?.at !== w.labfern[0]?.at);
  check("\"let it pass\" is accepted as an answer", w.labfern.some((x) => x.status === "passed") && w.labmoss.some((x) => x.status === "acted"));
  const kept = sql("labmoss", "SELECT content FROM episodes WHERE role = 'assistant' AND session_id = 'agent:labmoss:xanima-self'");
  check("what they did is kept as their own memory", kept.length > 0, kept[0]?.content);
  check("they still have their normal tools", ["read", "exec"].every((t) => calls[0]?.tools.includes(t)), `tools the model was given: ${calls[0]?.tools.join(" ")}`);

  const said = await chat("labmoss", "/selfwake stop");
  const at = Date.now();
  await sleep(1500); // a turn that was already running may finish
  const n = AGENTS.map((a) => wakes(a).filter((x) => x.at > at + 1500).length);
  await sleep(6000);
  const m = AGENTS.map((a) => wakes(a).filter((x) => x.at > at + 1500).length);
  check("/selfwake stop halts them at once", /Stopped: labmoss, labfern/.test(said) && String(m) === "0,0" && String(n) === "0,0", said.match(/Stopped:[^"\\]*/)?.[0] ?? said.slice(0, 1500));
  await chat("labmoss", "/selfwake start");
  check("/selfwake start brings them back", !!await until("back", 15, () => AGENTS.some((a) => wakes(a).some((x) => x.at > at + 8000))));

  save(config({ enabled: false, unlimited: AGENTS }));
  await sleep(4000);
  const off = Date.now();
  await sleep(6000);
  check("turning it off in the config file works without a restart", AGENTS.every((a) => wakes(a).every((x) => x.at <= off)));
  save(config({ enabled: true, unlimited: AGENTS }));
  check("and turning it back on does too", !!await until("on again", 20, () => AGENTS.some((a) => wakes(a).some((x) => x.at > off + 6000))));
  await stop(g);

  const c0 = Date.now();
  g = await gateway({ enabled: true, dailyMax: 1000, agents: ["labmoss"] });
  await until("one", 20, () => wakes("labmoss").some((x) => x.at > c0));
  check("on for one citizen only: the other never wakes", wakes("labmoss").some((x) => x.at > c0) && wakes("labfern").every((x) => x.at <= c0));
  await stop(g);

  const used = wakes("labfern").length;
  g = await gateway({ enabled: true, dailyMax: used + 2, unlimited: ["labmoss"] });
  const c1 = Date.now();
  await until("past the cap", 45, () => wakes("labmoss").filter((x) => x.at > c1).length >= 5);
  check("the daily cap stops the one who isn't on the unlimited list, and only that one", wakes("labfern").length === used + 2 && wakes("labmoss").filter((x) => x.at > c1).length >= 5, `capped: ${wakes("labfern").length - used} more wakes, unlimited: ${wakes("labmoss").filter((x) => x.at > c1).length}`);
  await stop(g);
  }
  await stop(model);

  const slow = start([join(HERE, "pretend-model.mjs")], { MODEL_MODE: "slow" });
  const c3 = Date.now(), mine = () => wakes("labmoss").filter((x) => x.at > c3);
  g = await gateway({ enabled: true, agents: ["labmoss"], unlimited: ["*"] });
  await until("mid-turn", 30, () => mine().some((x) => x.status === "started" && Date.now() - x.at > 2000));
  await stop(g);
  const cut = mine().at(-1), trips = sql("labmoss", "SELECT failures, paused_at FROM inner_wake_state")[0];
  g = await gateway({ enabled: true, agents: ["labmoss"], unlimited: ["*"] });
  const again = await until("awake again", 30, () => mine().length > 1);
  check("a restart in the middle of a turn is not a failure, and they wake again afterwards", cut?.status === "lost" && !trips?.failures && !trips?.paused_at && !!again, `the turn that was cut off: ${cut?.status} (${cut?.error})`);
  await stop(g); await stop(slow);

  const broken = start([join(HERE, "pretend-model.mjs")], { MODEL_MODE: "broken" });
  const c2 = Date.now();
  g = await gateway({ enabled: true, agents: ["labmoss"], unlimited: ["*"] });
  const paused = await until("breaker", 60, () => sql("labmoss", "SELECT * FROM inner_wake_state")[0]?.paused_at);
  await sleep(4000);
  const failed = wakes("labmoss").filter((x) => x.at > c2);
  check("three failed turns in a row stop even an unlimited citizen", !!paused && failed.length === 3 && failed.every((x) => x.status === "failed"), [sql("labmoss", "SELECT paused_reason FROM inner_wake_state")[0]?.paused_reason, ...mine().map((x) => `${x.at > c2 ? "" : "(before) "}${x.status}: ${x.error}`)].join("\n      "));
  await stop(g); await stop(broken);

  check("the lab only used its own brains", readdirSync(brains).filter((d) => !AGENTS.includes(d)).length === 0 && fingerprint() === before, `brains in the lab: ${readdirSync(brains).join(", ")}`);

  if (w) {
  console.log("\nWhat each citizen woke for (one second here is about an hour of need):");
  for (const a of AGENTS) { console.log(`\n  ${a}`); for (const x of w[a].slice(0, 6)) console.log(`    +${((x.at - t0) / 1000).toFixed(0).padStart(3)}s  ${x.reason.padEnd(42)} ${x.status}`); }
  console.log(`\nA prompt as the model saw it:\n  ${calls.find((c) => /It's been/.test(c.prompt))?.prompt ?? calls[0]?.prompt}`);
  }
} finally {
  for (const k of [...kids]) await stop(k);
  if (process.argv.includes("--keep")) console.log(`\nKept ${root}`); else rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
console.log(`\n${results.filter(Boolean).length} of ${results.length} checks passed.`);
process.exit(results.every(Boolean) ? 0 : 1);
