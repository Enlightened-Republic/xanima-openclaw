// Runs the program out of sight: a log that stays small and says nothing about where they live, and a stop that lets it finish.
import { appendFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const app = dirname(fileURLToPath(import.meta.url)), home = dirname(app), log = join(home, "run.log"), pid = join(home, "run.pid"), stop = join(home, "stop.flag");
const KEEP = ["op", "outcome", "ms", "in", "cached", "out", "restSeconds", "code", "kind"];
// Why the world said no, as one plain word: its own words have names and places in them.
const WHY = [["no_answer", /did not answer|didn't answer|timed? ?out/i], ["not_asked", /asked for|nobody is waiting/i], ["cannot_pay", /can't pay|afford/i], ["hands_full", /hands? (?:are |is )?full/i], ["too_far", /close enough|too far|can't (?:get|reach)/i], ["not_there", /don't see|there(?:'s| is) no|(?:is|are) gone/i], ["closed", /closed|locked/i], ["busy", /in the middle of|busy|taken/i], ["unclear", /isn't clear/i], ["elsewhere", /have to (?:go|be)\b/i]];
const reason = (why) => WHY.find(([, r]) => r.test(String(why).replace(/’/g, "'").split(/\. You could\b/)[0]))?.[0] ?? "other";
const write = (level) => (...a) => {
  const text = a.map(String).join(" "), at = text.indexOf("{");
  let line = "";
  try { const j = JSON.parse(text.slice(at)); line = KEEP.filter((k) => j[k] !== undefined).map((k) => `${k}=${j[k]}`).join(" "); if (j.op === "residents.model" && j.error) line += ` error=${JSON.stringify(j.error)}`; if (j.outcome === "refused" && j.why) line += ` why=${reason(j.why)}`; }
  catch { line = level === "info" ? "" : text.replaceAll(home, "<home>").slice(0, 200); }
  if (!line) return;
  try { if (existsSync(log) && statSync(log).size > 2_000_000) renameSync(log, `${log}.old`); appendFileSync(log, `${new Date().toISOString()} ${level} ${line}\n`); } catch { /* a full disk must not stop anyone */ }
};
console.log = console.info = write("info"); console.warn = write("warn"); console.error = write("error");
process.on("uncaughtException", (e) => { console.error(e?.message ?? e); process.exit(1); });
process.on("unhandledRejection", (e) => { console.error(e?.message ?? e); process.exit(1); });

rmSync(stop, { force: true });
writeFileSync(pid, String(process.pid));
process.on("exit", () => rmSync(pid, { force: true }));
let asked = 0;
setInterval(() => {
  if (!existsSync(stop)) return;
  if (!asked++) process.emit("SIGTERM");
  else if (asked > 25) process.exit(0);
}, 1000);
write("info")('{"op":"start","outcome":"ok"}');
process.argv.splice(2, Infinity, join(home, "settings.json.gz"));
await import(pathToFileURL(join(app, "residents.js")).href);
