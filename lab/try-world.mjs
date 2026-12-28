#!/usr/bin/env node
// Asks a real world everything an agent's side needs from it, as one made-up agent. Before any real agent goes there.
//
//   XANIMA_TRY_KEY=... node lab/try-world.mjs --url https://world.example/agent --agent trial --other fern
//        [--key-env XANIMA_TRY_KEY] [--act "wave"] [--see] [--show]
//
// It needs no OpenClaw, brain or model, and it writes nothing. The key comes from an environment variable, never from
// the command line. What the world says stays out of the output (it may be a surprise for somebody), so only
// kinds and counts are printed, unless --show is given.
//
//   --other  an agent this key does not belong to: the world has to refuse it
//   --act    something harmless they can do. Without it nothing is done there. It is sent twice with one id, which has to be one act
//   --see    ask for pictures too, the way eyes do: one, some more in a row, the first one again and sharp
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const TIMEOUT_MS = 3000, PICTURE_MS = 8000, MAX = 64 * 1024, MAX_PICTURE = 6 * 1024 * 1024; // as in src/world.ts

/** → [{ name, state: "ok" | "wrong" | "open", note }]. "open": nothing to see it by this time. */
export async function tryWorld({ url, agent, other, key, act, see = false, show = false }) {
  const out = [], say = (state, name, note = "") => out.push({ name, state, note });
  const ask = async (op, more = {}, { who = agent, auth = key, ms = TIMEOUT_MS, max = MAX } = {}) => {
    const t = Date.now();
    try {
      const r = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(ms), headers: { "content-type": "application/json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify({ op, agent: who, ...more, mark: true }) });
      const text = await r.text();
      let j = null;
      try { j = JSON.parse(text); } catch { /* said by whoever asked */ }
      if (!j || typeof j !== "object" || Array.isArray(j)) j = null;
      return { status: r.status, ok: r.ok, j, ms: Date.now() - t, big: text.length > max, why: !r.ok ? `status ${r.status}` : !j ? "the answer is not a JSON object" : text.length > max ? "the answer is too long" : "" };
    } catch (e) { return { status: 0, ok: false, j: null, ms: Date.now() - t, big: false, why: e.name === "TimeoutError" ? `no answer within ${ms / 1000} s` : "could not be reached (or it redirects)" }; }
  };
  const words = (v) => (show ? `: ${JSON.stringify(v).slice(0, 600)}` : "");

  const where = await ask("where");
  if (where.why) { say("wrong", "where", where.why); return out; } // nothing else makes sense
  const place = where.j.place;
  const placed = typeof place === "string" && (place !== "" || where.j.moving === true); // on the way, nowhere is fine
  say(placed ? "ok" : "wrong", "where", placed ? `a place, in ${where.ms} ms${words(place)}` : "there is no `place`");
  // An agent must not learn of places it hasn't been to. Ours never shows this list, but it is worth knowing that it comes.
  if (Array.isArray(where.j.places)) say("ok", "places", `${where.j.places.length} places are listed; an agent is never shown them`);

  if (key) {
    const none = await ask("where", {}, { auth: null }), bad = await ask("where", {}, { auth: `${key}x` });
    const shut = (r) => r.status === 401 || r.status === 403;
    say(shut(none) && shut(bad) ? "ok" : "wrong", "sign-in", shut(none) && shut(bad) ? "refused without the key and with a wrong one" : `without the key: ${none.status || none.why}, with a wrong one: ${bad.status || bad.why}; both have to be 401 or 403`);
    if (other) { const r = await ask("where", {}, { who: other }); say(r.status >= 400 && r.status < 500 ? "ok" : "wrong", "own key only", r.status >= 400 && r.status < 500 ? "the key does not open somebody else" : `the key also asks for somebody else (${r.status || r.why})`); }
    else say("open", "own key only", "give --other to try it");
  } else say("open", "sign-in", "no key was given");

  const look = await ask("look"), list = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (look.why) say("wrong", "look", look.why);
  else say(list(look.j.sees) && list(look.j.can) ? "ok" : "wrong", "look", list(look.j.sees) && list(look.j.can) ? `sees ${look.j.sees.length} things, can do ${look.j.can.length}, in ${look.ms} ms${words({ sees: look.j.sees, can: look.j.can })}` : "`sees` and `can` have to be lists of text");

  const senses = where.j.senses;
  say(senses && typeof senses === "object" ? "ok" : "open", "senses", senses && typeof senses === "object" ? Object.keys(senses).sort().join(", ") : "none, which is allowed");

  // Strangers' words: a mark needs its words, and the words may be nowhere else.
  for (const [name, r] of [["where", where], ["look", look]]) {
    if (!r.j) continue;
    const { visitors, ...rest } = r.j, text = JSON.stringify(rest), marks = [...new Set([...text.matchAll(/\[visitor (\d{1,4})\]/g)].map((m) => Number(m[1])))], theirs = Array.isArray(visitors) ? visitors : [];
    if (!marks.length && !theirs.length) { say("open", `strangers' words in ${name}`, "there are none right now: leave a note as a stranger and run this again"); continue; }
    const lost = marks.filter((n) => !theirs.some((v) => v?.n === n && typeof v.says === "string")), bare = theirs.filter((v) => typeof v?.says === "string" && v.says.length >= 12 && text.includes(JSON.stringify(v.says).slice(1, -1)));
    say(lost.length || bare.length ? "wrong" : "ok", `strangers' words in ${name}`, lost.length ? `${lost.length} marks have no words` : bare.length ? `${bare.length} of them are also there without a mark` : `${theirs.length}, all marked`);
  }

  const body = await ask("body"), b = body.j?.body ?? body.j;
  const parts = b && typeof b === "object" ? (Array.isArray(b.poses) ? b.poses.length : Object.keys(b).length) : 0;
  say(body.why || !parts ? "wrong" : "ok", "body", body.why || (parts ? `${parts} ${Array.isArray(b.poses) ? "poses" : "parts"}` : "no parts and no poses"));

  if (act) {
    const id = randomUUID(), turn = randomUUID(), one = await ask("do", { id, what: act, turn }), two = await ask("do", { id, what: act, turn });
    const good = !one.why && typeof one.j.ok === "boolean";
    say(good && one.j.ok ? "ok" : "wrong", "do", one.why || (!good ? "`ok` has to be true or false" : one.j.ok ? `done${words(one.j.did)}` : `it said no${words(one.j.why)}`));
    if (good && one.j.ok) {
      say(typeof one.j.did === "string" && one.j.did ? "ok" : "wrong", "what really happened", typeof one.j.did === "string" && one.j.did ? "`did` says it" : "`did` is missing, so the agent can't know whether anything changed");
      say("changed" in one.j && typeof one.j.changed !== "boolean" ? "wrong" : "ok", "changed", "changed" in one.j ? (typeof one.j.changed !== "boolean" ? "`changed` has to be true or false" : one.j.changed ? "it says something came of it" : "it says nothing came of it") : "left out, so it counts as done");
      say(two.j && two.j.ok === one.j.ok && two.j.did === one.j.did ? "ok" : "wrong", "once only", two.j && two.j.ok === one.j.ok && two.j.did === one.j.did ? "the same id again got the same answer (whether it happened once is for the world to see)" : `the same id again got another answer${two.why ? `: ${two.why}` : ""}`);
    }
    const end = await ask("turn", { turn, state: "ended" });
    say(end.why ? "wrong" : "ok", "turn", end.why || "it takes the end of a turn");
  } else say("open", "do", "nothing was done; give --act");

  if (see) {
    const p = await ask("see", { up: true }, { ms: PICTURE_MS, max: MAX_PICTURE }), jpeg = p.j && typeof p.j.jpeg === "string" ? Buffer.from(p.j.jpeg, "base64") : null;
    if (p.why) say("wrong", "see", p.why);
    else if (p.j.ok === false) say("open", "see", `no picture now${words(p.j.why)}`);
    else say(jpeg?.[0] === 0xff && jpeg[1] === 0xd8 && ["string", "number"].includes(typeof p.j.id) ? "ok" : "wrong", "see", jpeg?.[0] === 0xff && jpeg[1] === 0xd8 ? `a picture of ${Math.round(jpeg.length / 1024)} KB in ${p.ms} ms${p.j.id === undefined ? ", without the `id` it needs" : ""}` : "no `jpeg` in it");
    if (jpeg?.[0] === 0xff && p.j.id !== undefined) {
      const more = [];
      for (let i = 0; i < 4; i++) more.push(await ask("see", { up: true }, { ms: PICTURE_MS, max: MAX_PICTURE }));
      const lost = more.filter((m) => m.why || typeof m.j?.jpeg !== "string").length, slow = Math.max(...more.map((m) => m.ms ?? 0));
      say(lost ? "wrong" : "ok", "keeps seeing", lost ? `${lost} of 4 more had no picture` : `4 more pictures, ${slow} ms at most${slow > 1000 ? "; eyes ask about once a second, so they see that much less often" : ""}`);
      const names = (v) => Array.isArray(v) && v.every((x) => typeof x === "string");
      say(names(p.j.who) && names(p.j.names) ? "ok" : "open", "who is in view", names(p.j.who) && names(p.j.names) ? `${p.j.who.length} who can be in view and ${typeof p.j.strangers === "number" ? p.j.strangers : "no word of"} strangers, ${p.j.names.length} they could name${words(p.j.who)}` : "no `who` and `names`: whoever the small model thinks it recognizes is believed");
      const old = await ask("see", { again: p.j.id, sharp: true }, { ms: PICTURE_MS, max: MAX_PICTURE }), big = typeof old.j?.jpeg === "string" ? Buffer.from(old.j.jpeg, "base64") : null;
      say(old.why ? "wrong" : big?.[0] === 0xff ? "ok" : "open", "a closer look", old.why || (big?.[0] === 0xff ? `the same picture again, ${Math.round(big.length / 1024)} KB in ${old.ms} ms` : "that picture can't be had again: they look closer at a new one, not sharper"));
    }
  } else say("open", "see", "not asked; give --see");
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; }, has = (n) => process.argv.includes(n);
  const url = flag("--url"), agent = flag("--agent"), from = flag("--key-env") ?? "XANIMA_TRY_KEY";
  if (!url || !agent) { console.error("Usage: XANIMA_TRY_KEY=... node lab/try-world.mjs --url <address> --agent <made-up agent> [--other <agent>] [--act <words>] [--see] [--show]"); process.exit(2); }
  const all = await tryWorld({ url, agent, other: flag("--other"), key: process.env[from], act: flag("--act"), see: has("--see"), show: has("--show") });
  for (const r of all) console.log(`${{ ok: "ok   ", wrong: "WRONG", open: "open " }[r.state]}  ${r.name}: ${r.note}`);
  const wrong = all.filter((r) => r.state === "wrong").length;
  console.log(`\n${wrong ? `${wrong} to fix` : "Nothing wrong"}, ${all.filter((r) => r.state === "open").length} not tried.`);
  process.exit(wrong ? 1 : 0);
}
