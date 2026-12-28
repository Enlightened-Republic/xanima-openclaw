// Looks after `xanima-residents` on a Windows PC. assemble.mjs puts it into a folder; the steps are in README.md.
// node manage.mjs <install | key <team> | check | start | stop | status | remove>     Never prints a key.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const TASK = "Xanima Residents", KEY_NAME = "xanima-residents", BUDGET = 2;
const home = dirname(fileURLToPath(import.meta.url)), at = (...p) => join(home, ...p), pidFile = at("run.pid");
const say = (m) => console.log(m), fail = (m) => { console.error(m); process.exit(1); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settings = () => JSON.parse(gunzipSync(readFileSync(at("settings.json.gz"))).toString("utf8"));
const tasks = (...a) => spawnSync("schtasks", a, { encoding: "utf8", windowsHide: true });
const task = (...a) => { const r = tasks(...a); if (r.status !== 0) fail(`schtasks ${a[0]} failed: ${(r.stderr || r.error?.message || "").trim()}`); };
const running = () => { try { const p = Number(readFileSync(pidFile, "utf8")); process.kill(p, 0); return p; } catch { return 0; } };
const xml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const read = (p) => { try { return readFileSync(p, "utf8").trim(); } catch { return ""; } };

const todo = {
  /** Makes the sign-in task, switched off. Starts nothing. */
  install() {
    const user = execFileSync("whoami", { encoding: "utf8" }).trim(), file = at("task.xml");
    // Every five minutes as well: that brings it back after a crash, and does nothing while it runs.
    writeFileSync(file, `\ufeff<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled><UserId>${xml(user)}</UserId></LogonTrigger>
    <TimeTrigger><Repetition><Interval>PT5M</Interval></Repetition><StartBoundary>2026-12-28T00:00:00</StartBoundary><Enabled>true</Enabled></TimeTrigger>
  </Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit><Enabled>false</Enabled><Hidden>true</Hidden><Priority>7</Priority>
  </Settings>
  <Actions Context="Author"><Exec><Command>conhost.exe</Command><Arguments>--headless "${xml(process.execPath)}" --disable-warning=ExperimentalWarning "${xml(at("app", "run.mjs"))}"</Arguments><WorkingDirectory>${xml(home)}</WorkingDirectory></Exec></Actions>
</Task>`, "utf16le");
    mkdirSync(at("keys"), { recursive: true });
    task("/create", "/tn", TASK, "/xml", file, "/f");
    rmSync(file);
    say("The task is there and switched off. Nothing runs.");
  },
  /** Makes the model's key with Vercel's tool, in the team that is named, and puts it straight into its file. */
  key(team) {
    const file = settings().model.keyFile, path = at(file);
    if (read(path)) return say("There is a key already. Nothing was made.");
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(team ?? "")) fail("Say which team pays: node manage.mjs key <team>");
    // One string, because vercel is a .cmd on Windows. The team's name was checked above, and nothing else comes from outside.
    const vercel = (more) => { const r = spawnSync(`vercel ${more} --scope ${team} --no-color`, { shell: true, encoding: "utf8", windowsHide: true, timeout: 60_000 }); return { status: r.status, all: `${r.stdout ?? ""}\n${r.stderr ?? ""}` }; };
    const shown = (t) => t.replace(/vck_\S+/g, "<key>").trim().slice(0, 800);
    const seen = vercel("teams ls");
    if (seen.status !== 0 || !seen.all.split(/[^\w-]+/).includes(team)) fail(`This sign-in doesn't show a team "${team}". No key was made.\n${shown(seen.all)}`);
    say(`The key is made in the team ${team}.`);
    const r = vercel(`ai-gateway api-keys create --name ${KEY_NAME} --budget ${BUDGET} --refresh-period monthly`), found = [...new Set(r.all.match(/\bvck_[A-Za-z0-9_-]{16,}/g) ?? [])];
    if (found.length !== 1) fail(`No key was saved: Vercel's tool ended with ${r.status} and showed ${found.length} keys. If it did make one, delete "${KEY_NAME}" in Vercel. What it said, without keys:\n${shown(r.all)}`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, found[0], { mode: 0o600 });
    say(`The key is in ${file}, at most $${BUDGET} a month.`);
  },
  /** Do the parts load, does the key work, does the world answer? Asks the model nothing, so it costs nothing. */
  async check() {
    const s = settings(), k = read(at(s.model.keyFile)), results = [];
    const tell = (what, ok, more = "") => { results.push(ok); say(`${ok ? "OK " : "NOT"}  ${what}${more ? `: ${more}` : ""}`); };
    tell("node", Number(process.versions.modules) === 137, process.versions.node);
    if (!k) tell("the model's key", false, "its file is empty or missing");
    else try {
      const r = await fetch(`${s.model.url}/credits`, { headers: { authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(10_000) }), j = await r.json();
      tell("the model's key", r.ok, r.ok ? `$${Number(j.balance).toFixed(2)} of credit left` : `it answered ${r.status}`);
    } catch (e) { tell("the model's key", false, e.message); }
    const w = spawnSync(process.execPath, [at("app", "residents.js"), at("settings.json.gz"), "--check"], { encoding: "utf8", windowsHide: true, timeout: 30_000 });
    const loaded = w.status === 0 || /doesn't answer/.test(w.stdout ?? "");
    tell("the program and its parts load", loaded, loaded ? "" : (w.stderr || w.error?.message || "").trim().slice(0, 300));
    tell("the world answers", w.status === 0, w.status === 0 ? "" : "it is off, switched off there, or its key file is missing");
    if (results.includes(false)) process.exitCode = 1;
  },
  async start() {
    if (running()) return say("It runs already.");
    task("/change", "/tn", TASK, "/enable");
    task("/run", "/tn", TASK);
    for (let i = 0; i < 20 && !running(); i++) await wait(500);
    await wait(2000);
    if (!running()) fail("It didn't stay up. See the end of run.log. It is tried again every five minutes until you stop it.");
    say("It runs, and comes back by itself after a sign-in.");
  },
  async stop() {
    const t = tasks("/change", "/tn", TASK, "/disable"); // first, so nothing brings it back
    if (running()) {
      writeFileSync(at("stop.flag"), "");
      for (let i = 0; i < 70 && running(); i++) await wait(500);
      if (running()) fail(`It is still there after 35 seconds: process ${running()}.`);
      rmSync(at("stop.flag"), { force: true });
    }
    if (t.status !== 0) say("There is no task to switch off.");
    say("It is stopped and stays off.");
  },
  status() {
    const p = running(), t = tasks("/query", "/tn", TASK, "/fo", "csv", "/nh");
    say(p ? `It runs: process ${p}.` : "It doesn't run.");
    say(t.status === 0 ? `Task: ${t.stdout.trim()}` : "There is no task.");
    try { const d = JSON.parse(read(at("brains", "model-today.json"))); say(`Questions to the model on ${d.day}: ${Object.values(d.calls).reduce((a, b) => a + b, 0)} (tokens in ${d.in}, of those cached ${d.cached}, out ${d.out}${d.usd ? `, $${d.usd.toFixed(3)}` : ""}).`); } catch { say("No questions to the model yet."); }
    if (existsSync(at("run.log"))) say(`Log: ${statSync(at("run.log")).size} bytes in run.log.`);
  },
  /** Takes the task away. The folder stays, with what they remember, until somebody deletes it. */
  async remove() {
    await todo.stop();
    if (tasks("/query", "/tn", TASK).status === 0) task("/delete", "/tn", TASK, "/f");
    say(`The task is gone. What is left is this folder. Delete "${KEY_NAME}" in Vercel too, under AI Gateway, API keys.`);
  },
};
const what = process.argv[2];
if (!Object.hasOwn(todo, what ?? "")) fail(`Use: node manage.mjs <${Object.keys(todo).join("|")}>`);
await todo[what](process.argv[3]);
