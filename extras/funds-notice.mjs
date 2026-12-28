// Keeps a small low-funds notice list for the agents' eyes, from the OpenRouter balance. Run it once an hour:
//   node funds-notice.mjs --out <notices.json> --state <own file> --key-env <name of the variable with the key>
//        [--days 7] [--under 5] [--per-day 0.4]
// "low" when about --days days are left at the pace of the last week, or less than --under dollars; "out" when
// nothing is left. Once low it stays low until a top-up, then the list is empty again. When the balance can't be
// read nothing is written, so whoever reads the list sees by "at" (or the file's age) that it is old.
// No amount and no key ever goes in the list. --per-day is the pace assumed until there is a day of history.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

const DAY = 86_400_000, stamp = (now) => new Date(now).toISOString().replace(/^(\d+)-(\d+)-(\d+)T(\d+):(\d+).*/, "eyes-$1$2$3-$4$5");

/** The next state, and the list to write. `last` is what the previous call gave as `state`. */
export function check(last, { credits, usage }, now, { days = 7, under = 5, perDay = 0.4 } = {}) {
  const left = credits - usage, seen = [...(last?.seen ?? []).filter((s) => s.at < now && s.usage <= usage), { at: now, usage }];
  while (seen.length > 2 && now - seen[1].at >= 7 * DAY) seen.shift(); // one reading of a week ago or older stays, to measure from
  const span = now - seen[0].at, pace = span >= DAY ? ((usage - seen[0].usage) / span) * DAY : perDay;
  const lasts = left <= 0 ? 0 : pace > 0 ? Math.min(60, Math.floor(left / pace)) : 60;
  const topped = last !== undefined && last !== null && credits > last.credits;
  const short = left < under || lasts < days, open = topped ? undefined : last?.id;
  const id = open ?? (short ? stamp(now) : undefined);
  const list = id ? [{ id, about: "eyes", state: left <= 0 ? "out" : "low", days: lasts, at: new Date(now).toISOString() }] : [];
  return { state: { credits, seen, ...(id ? { id } : {}) }, list: { notices: list } };
}

/** Written beside it and then renamed, so that nobody ever reads half a file. */
function put(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(value), "utf8");
  renameSync(`${file}.tmp`, file);
}

export async function run({ out, state, key, url = "https://openrouter.ai/api/v1/credits", now = Date.now(), ...limits }) {
  const r = await fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`the balance answered ${r.status}`);
  const d = (await r.json())?.data, credits = d?.total_credits, usage = d?.total_usage;
  if (!Number.isFinite(credits) || !Number.isFinite(usage)) throw new Error("the balance came without numbers");
  let last;
  try { last = JSON.parse(readFileSync(state, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw new Error("the state file can't be read"); }
  const next = check(last, { credits, usage }, now, limits);
  put(state, next.state); // first, so that a notice never gets a second id
  put(out, next.list);
  return next.list;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; }, num = (n) => (flag(n) === undefined ? undefined : Number(flag(n)));
  const out = flag("out"), state = flag("state"), key = process.env[flag("key-env") ?? ""];
  try {
    if (!out || !state) throw new Error("--out and --state are needed");
    if (!key) throw new Error("the variable named by --key-env is not set");
    const { notices } = await run({ out, state, key, url: flag("url"), days: num("days"), under: num("under"), perDay: num("per-day") });
    console.log(notices.length ? `${notices[0].state}, about ${notices[0].days} days` : "enough");
  } catch (e) { console.error(`funds not checked: ${e.message}`); process.exitCode = 1; }
}
