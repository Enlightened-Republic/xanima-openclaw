#!/usr/bin/env node
// Lets two made-up agents live a few days in lab/pretend-village.mjs with everything Xanima has switched on: waking by
// themselves, eyes, needs and wants, feelings, tastes, friendships, promises, plans and acting. Real models decide.
//
//   npm run build
//   node lab/some-days.mjs --model-url https://…/v1 --model <name> --glance-model <one that sees> --out <folder>
//        [--days 2] [--max-cost 0.25] [--max-calls 400] [--openclaw <openclaw.mjs>] [--painter <playwright>]
//        [--model-key-env NAME] [--service <xanima-server's cli.js>] [--step 15]
//
// While somebody thinks, time is real. When everybody is done it jumps ahead (lab/skip-clock.mjs), so a day takes
// minutes. Their needs, rests and daily limits are the ordinary ones. Nothing here tells them what to do: they get
// three lines about who they are. The folder gets what they did and said, what woke them, what they saw, and their brains.
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)), REPO = resolve(HERE, "..");
const flag = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const URL_ = flag("--model-url")?.replace(/\/$/, ""), MODEL = flag("--model"), GLANCE = flag("--glance-model"), OUT = flag("--out"), SERVICE = flag("--service");
const DAYS = Number(flag("--days", "2")), MAX_COST = Number(flag("--max-cost", "0.25")), MAX_CALLS = Number(flag("--max-calls", "400")), STEP = Number(flag("--step", "15"));
const OPENCLAW = resolve(flag("--openclaw", join(REPO, "node_modules", "openclaw", "openclaw.mjs"))), PAINTER = flag("--painter");
if (!URL_ || !MODEL || !OUT) { console.error("Usage: see the top of lab/some-days.mjs"); process.exit(2); }
if ((process.env.HTTPS_PROXY || process.env.https_proxy) && process.env.NODE_USE_ENV_PROXY !== "1") {
  const local = [process.env.NO_PROXY ?? process.env.no_proxy, "127.0.0.1", "localhost"].filter(Boolean).join(",");
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: "inherit", env: { ...process.env, NODE_USE_ENV_PROXY: "1", NO_PROXY: local, no_proxy: local } }).status ?? 1);
}
const KEY = process.env[flag("--model-key-env", "XANIMA_TRY_MODEL_KEY")];
const PEOPLE = {
  juniper: { name: "Juniper", coat: "#d9a514", hair: "#5b3420", traits: ["social", "restless"], soul: "Warm and a little loud. Bad at sitting still. You moved into this village yesterday and know nobody yet.\n" },
  basil: { name: "Basil", coat: "#3d6b8e", hair: "#1d1d22", traits: ["curious", "loner"], soul: "Quiet, dry humour, notices small things. You moved into this village yesterday and know nobody yet.\n" },
};
const IDS = Object.keys(PEOPLE), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (secs, f) => { for (const end = Date.now() + secs * 1000; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v; } return null; };
const root = mkdtempSync(join(tmpdir(), "xanima-days-")), state = join(root, ".openclaw-days"), brains = SERVICE ? join(root, "service", "brains") : join(root, "brains"), plugin = join(root, "plugin"), clock = join(root, "clock"), worldLog = join(OUT, "village.log"), said = join(OUT, "said.log");
mkdirSync(OUT, { recursive: true });
for (const f of [worldLog, said]) writeFileSync(f, "");
for (const d of [state, brains, plugin]) mkdirSync(d, { recursive: true });
// It starts at seven in the morning, today.
const first = new Date(); first.setHours(7, 0, 0, 0);
let add = first.getTime() - Date.now();
const jump = (ms) => { add += ms; writeFileSync(clock, String(add)); }, now = () => Date.now() + add;
jump(0);

// ─── the models, through here: the key stays here, and what it costs is counted ───
const m = { calls: 0, glances: 0, open: 0, last: Date.now(), cost: 0, in: 0, cached: 0, out: 0, bad: 0, full: false, by: {} };
const mind = createServer((q, r) => void (async () => {
  const all = []; for await (const c of q) all.push(c);
  const b = JSON.parse(Buffer.concat(all).toString("utf8") || "{}"), glance = b.model === "glance", who = glance ? "glance" : b.model;
  if (!b.messages) return void r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ object: "list", data: [] }));
  if (m.cost >= MAX_COST || m.calls >= MAX_CALLS) { m.full = true; return void r.writeHead(429, { "content-type": "application/json" }).end("{\"error\":{\"message\":\"the lab's limit\"}}"); }
  glance ? m.glances++ : (m.calls++, m.open++);
  try {
    const { max_completion_tokens: _a, max_tokens: _b, ...ask } = b;
    const send = () => fetch(`${URL_}/chat/completions`, { method: "POST", headers: { "content-type": "application/json", ...(KEY ? { authorization: `Bearer ${KEY}` } : {}) }, body: JSON.stringify({ ...ask, max_tokens: glance ? 500 : 1500, model: glance ? GLANCE : MODEL, ...(glance ? { reasoning: { enabled: false } } : {}), ...(b.stream ? { stream_options: { include_usage: true } } : {}) }) });
    let a = await send();
    for (let i = 1; i < 6 && (a.status === 429 || a.status >= 500); i++) { await a.arrayBuffer(); m.last = Date.now(); await sleep(i * 3000); a = await send(); } // free tiers let only so many through at a time
    if (!a.ok) m.bad++;
    r.writeHead(a.status, { "content-type": a.headers.get("content-type") ?? "application/json" });
    let text = ""; const read = new TextDecoder();
    for await (const c of a.body ?? []) { text += read.decode(c, { stream: true }); r.write(c); }
    r.end();
    const u = [...text.matchAll(/"usage":\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g)].at(-1), use = u ? JSON.parse(u[1]) : {};
    m.cost += Number(use.cost ?? 0) || 0; m.in += use.prompt_tokens ?? 0; m.cached += use.prompt_tokens_details?.cached_tokens ?? 0; m.out += use.completion_tokens ?? 0;
    const words = [...text.matchAll(/"content":\s*("(?:[^"\\]|\\.)*")/g)].map((x) => JSON.parse(x[1])).join(""), tools = [...text.matchAll(/"name":\s*"([a-z_]{3,40})"/g)].map((x) => x[1]), args = [...text.matchAll(/"arguments":\s*("(?:[^"\\]|\\.)*")/g)].map((x) => JSON.parse(x[1])).join("");
    const flat = (x) => (typeof x.content === "string" ? x.content : (x.content ?? []).map((p) => p.text ?? "").join("\n"));
    appendFileSync(said, `${JSON.stringify({ at: now(), who, words, ...(tools.length ? { tools, args } : {}), ...(glance ? { picture: b.messages[0].content.filter((p) => p.image_url).at(-1)?.image_url.url } : { asked: b.messages.filter((x) => x.role === "user").slice(-3).map(flat).filter((x) => !x.startsWith("OpenClaw runtime context")).at(-1) ?? "", after: b.messages.at(-1).role === "tool" ? flat(b.messages.at(-1)) : undefined, system: m.by[who] ? undefined : flat(b.messages[0]) }) })}\n`);
    m.by[who] = (m.by[who] ?? 0) + 1;
  } catch { m.bad++; r.destroyed || r.end(); } finally { if (!glance) m.open--; m.last = Date.now(); }
})());
await new Promise((ok) => mind.listen(0, "127.0.0.1", ok));
const port = () => new Promise((ok) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const [gw, wp, sp] = [await port(), await port(), await port()], at = `http://127.0.0.1:${mind.address().port}/v1`;

const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, DO_NOT_TRACK: "1", XANIMA_DATA_DIR: brains, OLLAMA_BASE_URL: "http://127.0.0.1:9", SKIP_CLOCK: clock, NODE_OPTIONS: `--import=${join(HERE, "skip-clock.mjs")}`, ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}), ...(process.env.TZ ? { TZ: process.env.TZ } : {}) };
const kids = [], start = (args, more = {}) => { const p = spawn(process.execPath, args, { cwd: root, env: { ...env, ...more } }); p.out = ""; for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { p.out += d; }); kids.push(p); return p; };
for (const f of ["dist", "openclaw.plugin.json", "package.json", "brain-docs"]) cpSync(join(REPO, f), join(plugin, f), { recursive: true });
const index = join(plugin, "dist", "index.js"), code = readFileSync(index, "utf8"), after = "const require = __createRequire(import.meta.url);\n";
if (!code.includes(after)) throw new Error("the plugin is built another way now: its clock can't be set");
writeFileSync(index, code.replace(after, () => `${after}const Date = globalThis.labDate;\n`));
symlinkSync(join(REPO, "node_modules"), join(plugin, "node_modules"), "junction");
for (const [a, p] of Object.entries(PEOPLE)) {
  mkdirSync(join(root, "ws", a), { recursive: true });
  for (const [f, t] of Object.entries({ "AGENTS.md": "This is your own life. Nobody gives you tasks here. Do what you feel like, or nothing.\n", "SOUL.md": p.soul, "IDENTITY.md": `- **Name:** ${p.name}\n`, "USER.md": "Nobody looks over your shoulder.\n" })) writeFileSync(join(root, "ws", a, f), t);
}
const innerLife = { traitsByAgent: Object.fromEntries(IDS.map((a) => [a, PEOPLE[a].traits])), selfWake: { enabled: true, pulseSeconds: 1, dailyMax: 16, talksPerHour: 14, quietMinutes: 5, world: { url: `http://127.0.0.1:${wp}` }, ...(GLANCE && PAINTER ? { eyes: { glance: { url: `${at}/chat/completions`, model: "glance" }, perDay: 300, everySeconds: 2 } } : {}) } };
const tokens = join(root, "tokens");
if (SERVICE) {
  mkdirSync(tokens);
  for (const a of IDS) writeFileSync(join(tokens, `${a}.token`), JSON.parse(spawnSync(process.execPath, [SERVICE, "token", "mint", "--root", join(root, "service"), "--agent", a, "--scopes", "read,write", "--json"], { env, encoding: "utf8" }).stdout).token, { mode: 0o600 });
  writeFileSync(join(root, "service", "config.json"), JSON.stringify({ sleep: { enabled: false }, brain: { innerLife } }));
}
const version = spawnSync(process.execPath, [OPENCLAW, "--version"], { env, encoding: "utf8" }).stdout.trim(), [year, month] = (/(\d{4})\.(\d+)/.exec(version) ?? []).slice(1).map(Number);
writeFileSync(join(state, "openclaw.json"), JSON.stringify({
  update: { checkOnStart: false }, gateway: { mode: "local", port: gw, bind: "loopback", auth: { mode: "token", token: "lab-only" } },
  models: { mode: "replace", providers: { lab: { baseUrl: at, apiKey: "none", api: "openai-completions", models: IDS.map((a) => ({ id: a, name: a, contextWindow: 128000, maxTokens: 4096, input: ["text"], reasoning: false, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })) } } },
  skills: { workshop: { autonomous: { mode: "off" } } }, // it goes over their talks afterwards, in their own session, at their cost
  tools: { deny: ["group:runtime", "group:fs", "group:web", "group:ui", "group:automation", "group:nodes"] },
  agents: { ownership: "explicit", defaults: { workspace: join(root, "ws"), skipBootstrap: true, skills: [], ...(year * 12 + month < 2026 * 12 + 12 ? { heartbeat: { every: "0m" } } : {}) }, entries: Object.fromEntries(IDS.map((a) => [a, { workspace: join(root, "ws", a), model: `lab/${a}` }])) },
  plugins: { allow: ["xanima"], load: { paths: [plugin] }, entries: { xanima: { enabled: true, hooks: { allowConversationAccess: true }, config: { agents: IDS, consolidationCronEnabled: false, ...(SERVICE ? { brainMode: "remote", brainUrl: `http://127.0.0.1:${sp}`, brainTokenFile: join(tokens, "{agentId}.token") } : {}), innerLife } } } },
}, null, 2));

const stop = () => { for (const p of kids) if (p.exitCode === null) p.kill("SIGKILL"); };
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { stop(); process.exit(1); });
let g;
try {
  const ALL = { SKIP_CLOCK_ALL: "1" }, serve = async () => { const s = start([SERVICE, "serve", "--root", join(root, "service"), "--port", String(sp), "--tailnet-ip", "none"], ALL); await sleep(3000); return s; };
  let service = SERVICE ? await serve() : null;
  start([join(HERE, "pretend-village.mjs")], { PORT: String(wp), LOG: worldLog, ...ALL, PEOPLE: JSON.stringify(PEOPLE), ...(PAINTER ? { PAINTER } : {}) });
  g = start([OPENCLAW, "--profile", "days", "gateway", "--port", String(gw)]);
  if (!(await until(90, () => g.exitCode !== null || /"op":"gateway_start","outcome":"ready"/.test(g.out))) || g.exitCode !== null) throw new Error(`OpenClaw did not start:\n${g.out.slice(-3000)}`);
  console.log(`${version}. ${IDS.join(" and ")} live in the village for ${DAYS} days.`);
  const day = (d) => first.getTime() + d * 86_400_000, calm = async (ms) => { while (!m.full && (m.open > 0 || Date.now() - m.last < ms)) await sleep(200); };
  for (let d = 0; d < DAYS && !m.full; d++) {
    while (!m.full && now() < day(d) + 15.5 * 3600_000 && g.exitCode === null) { m.last = Math.max(m.last, Date.now() - 500); await calm(4000); jump(STEP * 60_000); }
    console.log(`day ${d + 1} is over: ${m.calls} calls, ${m.glances} glances, $${m.cost.toFixed(4)}`);
    if (d === DAYS - 1 || m.full) break;
    jump(day(d) + 20.5 * 3600_000 - now()); // half past three at night: they sleep, as they do on a brain service
    if (service) {
      service.kill(); await until(10, () => service.exitCode !== null || service.signalCode);
      const z = spawnSync(process.execPath, [SERVICE, "sleep", "now", "--force", "--root", join(root, "service"), "--port", String(sp)], { env: { ...env, ...ALL }, encoding: "utf8" });
      console.log(`  ${(z.stdout + z.stderr).trim().split("\n").at(-1)}`);
      service = await serve();
    }
    jump(day(d + 1) - now());
  }
} finally {
  for (const p of kids) if (p.exitCode === null) p.kill("SIGTERM");
  await sleep(1500); stop(); mind.close(); mind.closeAllConnections(); await sleep(800);
  writeFileSync(join(OUT, "gateway.log"), g?.out ?? "");
  if (existsSync(brains)) cpSync(brains, join(OUT, "brains"), { recursive: true });
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
writeFileSync(join(OUT, "sum.json"), JSON.stringify(m, null, 1));
console.log(`${m.calls} calls (${m.bad} failed), ${m.glances} glances, $${m.cost.toFixed(4)}, ${m.in} tokens in (${m.cached} cached), ${m.out} out${m.full ? ". It ended at the lab's limit" : ""}.`);
