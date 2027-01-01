// A body in a world (innerLife.selfWake.world, off by default).
//
// The owner points this at something that runs a world: a game, a simulation, a robot. That world
// owns the bodies and everything that takes time. This lets an agent sense it and act in it:
//
//   - Each turn it starts by itself says what is around it and what it can do there.
//   - It acts with the last line of its answer, "DO: sit on the bench, because my feet hurt". Words
//     and action are one answer, so they fit together and cost one turn. In any other turn the tool
//     `brain_do` does the same.
//   - It can decide on a few things in a row, "DO: go to the pond, then sit on the bench". They happen one
//     after another without asking it again. It hears about it when something goes differently, or at the
//     end when it adds "then tell me". The brain remembers how far it got, so a restart loses nothing.
//   - What it does often becomes a habit: "DO: go to the bench as usual" is the whole row it always does there.
//     Habits come only from what worked for this agent before, and what it sees brings them to mind.
//   - What a person does in their head or with a word needs no world: "remind me when Wren's awake to ask about
//     lunch", "invite Wren to a film at 7", "say yes to Wren". The brain does those, in the same line.
//   - What it says or writes goes between quotes, "DO: text Gano: \"on my way\"", and arrives exactly so,
//     without the quotes: `text Gano: on my way`. Everything after the first colon is theirs.
//   - It can make up a move in plain words, "make up a dance called rain dance: arms up, then spin", and use
//     the name from then on. Without a name it is done once, and "call that rain dance" keeps it.
//     The world tries a move before it is kept.
//   - The world is told when a turn that started something has ended or was cut off, and hears from
//     a running one every few seconds. So a pour that was cut off halfway stays halfway, and its
//     agent is woken to go on with it.
//
// The world answers POST <url> with JSON. `op` says what is asked:
//
//   where  { agent }                             -> { place, moving?, places?, unfinished?: { id, what }, finished?: { id, what, ok?, changed? }, readyIn? }
//                                                `finished.id` is the id that `do` had. `ok: false`: it did not go the way they meant
//                                                it to, so they are asked what now. Otherwise nobody is, and the next step follows.
//                                                `changed: false` in it says the same as in the answer to `do`.
//                                                It may stay here until the next `do`: they are told once.
//                                                `unfinished` is for what was cut off, not for what they left themselves: they are
//                                                asked about it, and going on sends that same id again.
//                                                `heard?: [{ id, says, from?, fromId?, visitor? }]`: said to them, face to face. It wakes them at once.
//                                                Each id is told once, so it may stay here for a while. `fromId` only when the world is sure
//                                                who it is, `visitor: true` for somebody from outside. What they only overhear goes in `sees`,
//                                                or has `toYou: false` here, and then it wakes nobody.
//                                                Residents read more in it, and in `senses`: src/residents/town.ts.
//                                                Something that takes time has `readyIn` or `moving` here for as long as it runs.
//                                                `senses.sleep: { hours, sleepy?, asleep?, minutesLeft? }`: hours since they last slept enough. While `asleep`,
//                                                nothing of their own accord wakes them, the host's check-ins and the jobs in `quietJobs` are left out, and
//                                                "stay asleep" isn't sent. Somebody who turns to them, an alarm (`alerts`) and a text still wake them.
//                                                `senses.phone: { silent?, until?, unread? }`: on a silent phone a text wakes nobody, and is new when it is on again.
//   look   { agent }                             -> { sees: [text], can: [text] }     what `finished` said counts as told now
//   seen   { agent, texts: [id] }                -> { read: [id], left: [id] }   optional: they were given the words of these `texts` in a turn that went well,
//                                                so they need not stay new on the phone. Never after a turn that was cut off. What is in
//                                                `left` is named again with the next one, as long as it stands in `texts`.
//   ideas  { agent }                             -> { ideas: [{ title, say: [text] }] }   optional: what people do in this world, beyond what is at hand,
//                                                with [ ] where they put something of their own. Asked when how to act is told in full,
//                                                and told once in a conversation, later only what is new. A world without it answers 400 or 404.
//   body   { agent }                             -> { body: { "left arm": { poses: ["up"], turns: { lift: [-60, 180] } } } }
//                                                A part with `free: true`, and one called "whole body", takes any words
//                                                too: { "whole body": "crouch low and sway" }. They come exactly as written.
//                                                or, where a body is a set of drawings, the plainest first:
//                                                { poses: ["standing", "wave", { name: "arms up", also: ["cheer"] }] }
//   where and do, asked with `pictures: true`     -> also `pictures: [{ id, about?, by?, from?, at?, own?, visitor? }]`: photos that are new on their phone, or that
//                                                an act asked for. `by` took it (`own`: they did), `from` sent it. `at` is the local time, without
//                                                a zone. In `where` one may stay: each conversation is told once. A text brings one as `photo: id`.
//   see    { agent, photo: id or "last" }         -> { ok, id, jpeg, about?, by?, ... } the same, with the picture. `drawing: true`: not ready yet.
//   see    { agent, up?, again?, sharp? }        -> { ok, id, jpeg, grey?, place?, walking?, turning?, blocked?, who?, names?, strangers?, people? }
//                                                What is in front of them, as a JPEG in base64, asked about once a second. `up` is
//                                                for someone in a turn, who isn't asleep. `again` with an `id` is that same picture,
//                                                `sharp` a bigger one of it. `who` has everybody who can be in view and `names`
//                                                everybody they could name: someone who is only in `names` isn't believed. `strangers`
//                                                is how many more can be in view whose names they were never told, 0 for nobody; that
//                                                many people without a name are believed, and none when it is left out. A world that
//                                                gives it has no names floating over heads: somebody they know who is there may be
//                                                described without one, and is recognised when it can be nobody else. `people` is the way
//                                                they know a face: [{ name?, x, y }], everybody really visible in exactly this picture and
//                                                nobody who is hidden, x and y (0 to 1) the middle of the head, `name` only for those they
//                                                know. With it, a friend is recognised in a group too. `do` with
//                                                `at: { picture, x, y }` (0 to 1) turns their eyes to a spot in a picture.
//   do     { agent, id, what | move, because?, turn? } -> { ok, did?, why?, readyIn?, changed? }      the same id again is the same act, never a second one
//                                                `changed: false` beside `ok: true`: they went through the motions, but what they were
//                                                after did not come about ("tries to fly to the moon"). `did` says what it looked like.
//                                                They are told, the rest of what they meant to do in a row doesn't follow, and it
//                                                becomes no habit. Left out: nothing is said about it, and it counts as done. So a
//                                                wave, a dance or something said leaves it out: those are whole when they are done.
//                                                Beside `readyIn` it is not read: how that goes is for `finished` to say.
//                                                `did` can be up to 1000 characters (what a letter says), `why` up to 600; the rest is cut off
//                                                When the world made steps out of free wording ("crouch low, spin twice"), it
//                                                may add `move: { steps }`, so "call that storm dance" can keep them.
//   try    { agent, move: { name, steps } }      -> { ok, why? }                      nothing moves
//   turn   { agent, turn, state }                -> anything                          "on" (still running), "ended", "cut". A resident who starts to think
//                                                is "on" from that moment, under an id that no `do` has, and it just stops
//
// `{ ok: false, off: true }` to anything: this one has no body there for now. Nothing wakes a resident then, and nothing is logged.
//
// Every question has `mark: true`. A world where strangers can write may then send their words apart, as
// "[visitor 1]" and `visitors: [{ n: 1, visitor: true, says }]` (world-words.ts). Words of others belong
// between quotes in any text: what an agent saves after reading them is marked as not its own.
//
// A move's steps are [{ hold: { "left arm": "up" }, seconds }]. With drawings they are [{ hold: { pose:
// "wave" }, seconds }], and `meant: { pose: "bow" }` beside it says what was asked for where the drawing
// is only the nearest one there is: a world can keep those as a list of what to draw next. Once it is
// among the poses, the move uses it.
//
// `readyIn` is in milliseconds: when to ask again because something will have come to its end.
// Only the owner's config names the world. What it says is shown as a description, never as an
// instruction, and nothing here can do more than ask that one address.

import { readFileSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { randomUUID } from "node:crypto";
import * as core from "xanima-core";
import { setInHand } from "./tools-in-hand.js";
import { isSelfWakeSessionKey } from "./system-noise.js";
import { answering, type Afar, type Offer } from "./residents/town.js";
import { LONG, marksOf, opened, othersSpeak, quoted, tame, visitorsIn, type Heard } from "./world-words.js";

type Awaitable<T> = T | Promise<T>;
type Log = { warn: (m: string) => void };
export interface MoveStore {
  list(agentId: string): Awaitable<core.Move[] | null>;
  /** They don't want it any more. */
  drop?(agentId: string, name: string): Awaitable<unknown>;
  keep(agentId: string, m: { name: string; like: string; steps: core.MoveStep[] }): Awaitable<{ ok?: boolean; error?: string } | null>;
  used(agentId: string, name: string): Awaitable<unknown>;
}
/** What they set out to do and how far it got (xanima-core's inner-intent). */
export interface IntentStore {
  get(agentId: string): Awaitable<core.Intent | null>;
  keep(agentId: string, it: core.Intent | null): Awaitable<unknown>;
}
/** What they have got used to (xanima-core's inner-habits). A brain service without it answers null, and then there are no habits. */
export interface HabitStore {
  get(agentId: string): Awaitable<core.Habits | null>;
  practise(agentId: string, p: core.Practice): Awaitable<unknown>;
  tool(agentId: string, name: string): Awaitable<unknown>;
}
/** Small verbs in plain words (xanima-core's inner-verbs). null: it is none of those, so the words are for the world. */
export type Say = (agentId: string, text: string) => Awaitable<{ ok: boolean; did?: string; why?: string } | null>;
export interface Act { what?: string; /** A spot in a picture they saw: x and y from 0 to 1, from the top left. */ at?: { picture: string; x: number; y: number }; /** Only turning their eyes, to what the words name. */ look?: true; because?: string; move?: core.MoveInput; error?: string }
export interface ActResult { ok: boolean; did?: string; why?: string; /** It didn't work, and what came after it is being done all the same. */ went?: true; /** Something they should know about it, such as a pose that isn't drawn. */ note?: string; /** There are somebody else's words in it. */ others?: true; }
/** `go`: still to be done. `skipped`: not done, because it leaned on what didn't work. `ask`: they want to hear about it when the rest is done. */
export interface Refused { why: string; go: string[]; skipped: string[]; ask?: boolean; others?: boolean }
/** A photo on their phone, without the picture. */
export interface Photo { id: string; about: string; by: string; from: string; at: string; own: boolean; visitor: boolean; /** It came with a text. */ text?: true }
const photosOf = (list: unknown, more: { text?: true } = {}): Photo[] => (Array.isArray(list) ? list.slice(0, 20) : []).flatMap((p: Record<string, unknown> | null) => {
  const id = typeof p?.["id"] === "string" || typeof p?.["id"] === "number" ? String(p["id"]) : "";
  // The id is said back to us in a call, so nothing but an id gets through.
  return /^[\w.:-]{1,120}$/.test(id) ? [{ id, about: tame(p!["about"], 160), by: tame(p!["by"], 40), from: tame(p!["from"], 40), at: clock(p!["at"]), own: p!["own"] === true, visitor: p!["visitor"] === true, ...more }] : [];
});
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2027-01-01T11:33" is the time there, so it is never counted into another zone. */
const clock = (at: unknown): string => { const m = /^\d{4}-(\d\d)-(\d\d)T(\d\d:\d\d)/.exec(typeof at === "string" ? at : ""), month = m && MONTHS[Number(m[1]) - 1]; return month ? `${month} ${Number(m![2])} at ${m![3]}` : ""; };
/** "outside the bakery, taken by you, January 1 at 11:33" */
export const aboutPhoto = (p: Photo): string => {
  const who = (n: string) => (p.visitor && !/^a visitor/.test(n) ? `a visitor called ${n}` : n);
  return [p.about, p.own ? "taken by you" : p.by ? `taken by ${who(p.by)}` : "", p.from ? `sent by ${p.by || p.own ? p.from : who(p.from)}` : "", p.at].filter(Boolean).join(", ");
};
/** What is before their eyes. `jpeg` and `grey` in base64. */
const inPicture = (list: unknown[]): NonNullable<Seen["people"]> => list.slice(0, 40).flatMap((p) => {
  const { name, x, y, head, close } = (p ?? {}) as { name?: unknown; x?: unknown; y?: unknown; head?: unknown; close?: unknown }, n = lines([name], 1, 40)[0];
  return typeof x === "number" && typeof y === "number" && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? [{ ...(n ? { name: n } : {}), x, y, ...(head === false ? { head } : {}), ...(close === true ? { close } : {}) }] : [];
});
export interface Seen { id: string; /** How old the picture is, in ms, where it isn't from just now. */ age?: number; jpeg: string; grey?: string; place?: string; moving: boolean; blocked: boolean; /** Everyone who can be in view, by name, and everyone who lives there. Only from a world that knows. */ who?: string[]; names?: string[]; /** How many more people can be in view, whose names this agent was never told. Given at all: names aren't written over heads there. */ strangers?: number; /** Everybody visible in this picture, and where (0 to 1); a name only for those this agent knows. `head: false`: that spot is another part of them, or the edge nearest to them, not their face. `close`: right in front of this agent. */ people?: Array<{ name?: string; x: number; y: number; head?: false; close?: true }> }
export interface WorldOptions {
  /** innerLife.selfWake.world as the config file has it now. */
  live: () => unknown;
  /** How long they stay with something before the next step, where the world only knows that they have begun: a smoke, a nap. In milliseconds. */
  stays?: (act: string) => number;
  /** What `where` says, made to fit before anything reads it. */
  fit?: (where: Record<string, unknown>, agentId: string) => Record<string, unknown>;
  /** The same for whoever has a life outside it too: what is right in front of them, and what they can say yes or no to. Instead of `fit`. */
  facing?: (where: Record<string, unknown>, agentId: string) => { where: Record<string, unknown>; lines: (woke: string) => string[]; held: readonly Offer[]; afar?: readonly Afar[] };
  /** Can they open a photo (brain_look)? Then the world is asked for what is on their phone. */
  photos?: () => boolean;
  /** What stood around them in an earlier turn isn't in front of them any more, so how to act is told in full every time. */
  forgets?: true;
  moves: MoveStore;
  intent: IntentStore;
  habits: HabitStore;
  say?: Say;
  /** The world said no to `act`. What they are told about it, and which of the steps that came after it still make sense. `where` is the
      world's answer from just now. Left out: a no ends what they set out to do. */
  refused?: (act: string, why: string, after: readonly string[], where: Record<string, unknown>) => Refused;
  /** Something this agent started will have come to its end after this long. */
  later: (agentId: string, ms: number) => void;
  log: Log;
}

/** A drawing or a part that is new is known after this long. */
const BODY_MS = 60_000;
export const NO_ANSWER = "the world did not answer";
/** All they are told of what people do in a world. */
const MAX_IDEAS = 7000;
const TEACH_EVERY = 20, TEACH_MS = 3 * 60 * 60_000;
const TIMEOUT_MS = 3000, PICTURE_MS = 8000, MAX_BYTES = 64 * 1024, MAX_PICTURE = 6 * 1024 * 1024;
/** How often the world hears that a turn which is doing something still runs. A world should give up on one after a few of these. */
export const HOLD_MS = 2000;
/** What they did can be reading a letter or a sign: then this is what it said. */
export const MAX_DID = 1000;
const MAX_LATER = 60 * 60_000;
const LONGEST_SLEEP = 9 * 60 * 60_000;
/** Going on sleeping is nothing to do: sent to the world, it would end the sleep they are in. */
const SLEEPS_ON = /^(?:(?:just|simply|quietly|peacefully)\s+)?(?:(?:stay|remain|keep|continue|carry on|go on|lie|rest)\b.*\b(?:asleep|sleep(?:ing)?|in bed|dreaming|napping)\b|(?:go|fall|drift|slip|sink)\s+(?:right\s+)?back\s+(?:to\s+sleep|asleep|off)\b|sleep(?:\s+on)?$|sleep\s+(?:on|until|till|through|some more|a bit more|a little longer)\b)/i;
const GETS_UP = /\b(?:awake|wake|get up|getting up|stay up|stop|don't|do not|not|instead)\b/i;
export const sleepsOn = (what: string): boolean => SLEEPS_ON.test(what.trim()) && !GETS_UP.test(what.replace(/\b(?:until|till|before)\b.*$/i, ""));

const line = (s: unknown, max: number) => (typeof s === "string" ? s : "").replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, max);
const lines = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map((x) => line(x, max)).filter(Boolean) : []);

const QUOTED = /"[^"\n]*"|“[^”\n]*”/g;
const SPEAKS = /^((?:(?!make up|invent|create|come up)[^:"“]{0,200}\b)?(?:say|whisper|shout|call out|tell|text|message|post|reply|answer|comment|write|leave a note|sign)\b(?:[^:"“]|"[^"\n]{0,80}"|“[^”\n]{0,80}”){0,80}:)\s+(?=[^\s"“])(.+)$/i;
/** What they say or write is theirs, word for word. Without quotes, everything after the colon is it. */
const quoteWords = (s: string): string => { const m = SPEAKS.exec(s.trim()); return !m ? s : m[2]!.includes('"') ? `${m[1]} “${m[2]!.replace(/[“”]/g, '"')}”` : `${m[1]} "${m[2]}"`; };
/** For the world: what comes after the colon is theirs, so the quotes around it are not part of it. */
const unquoted = (s: string): string => s.replace(/^((?:[^:"“]|"[^"\n]*"|“[^”\n]*”)*:\s*)(?:"([^"\n]*)"|“([^”\n]*)”)$/, (_m, head: string, a?: string, b?: string) => head + (a ?? b ?? ""));
/** Do something with a sentence while what is between quotes is out of reach. */
function aside<T>(s: string, f: (s: string, back: (t: string) => string) => T): T {
  const kept: string[] = [], out = s.replace(QUOTED, (q) => `\uE000${kept.push(q) - 1}\uE001`);
  return f(out, (t) => t.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => kept[Number(i)] ?? ""));
}
const TELL = /[\s,;.]*(?:,|;|\band\b)\s*(?:and\s+)?(?:then\s+)?(?:tell|wake)\s+me\b.*$/i;
/** "go to the pond, then sit down, then tell me" is two things to do, and wanting to hear about it. Only "then" splits: "salt and pepper" is one thing. */
export function splitSteps(what: string): { acts: string[]; tell: boolean } {
  return aside(quoteWords(what), (what, back) => {
    const acts = what.replace(TELL, "").split(/\s*[,;]\s*(?:and\s+)?then\s+|\s+and\s+then\s+|(?<=\uE001)[.\s]*then\s+/i).map((a) => a.replace(/^[\s,;]+|[\s,;.!]+$/g, "")).filter(Boolean);
    return { acts: acts.map(back), tell: TELL.test(what) };
  });
}
/** Something that is over within this time is finished before they feel like anything else. */
const SOON_OVER = 10 * 60_000;
/** What is over within this time is waited for. */
const ONLY_WORDS = /^["“]|^(?:say|tell|answer|reply|whisper|shout|call out)\b/i;
const ALMOST = 10_000, MEANT = 3 * 60_000;
/** What goes along with something else, or is there to end it. */
const ALONGSIDE = /^["“]|^(?:say|tell|answer|reply|whisper|shout|call out|text|look|watch|listen|wave|nod|smile|laugh|remind|stop|cancel|get off|get out|stay|wait|carry on|go on|keep going|continue|finish)\b/i;
const GO_ON = /^(?:carry on|go on|keep going|continue|finish)\b/i;

/** ", then make tea" after a reason. "And then I want to find somebody" is still the reason. */
/** What an answer says, and what it does. Only the first DO: counts. */
export function splitAct(text: string): { words: string; act?: Act } {
  const m = /^[ \t>*_`]*DO:[*_`]*[ \t]*/im.exec(text);
  if (!m) return { words: text.trim() };
  const before = text.slice(0, m.index).replace(/```\w*\s*$/, ""), rest = text.slice(m.index + m[0].length);
  const more = (s: string) => s.split("\n").filter((l) => !/^[ \t>*_`]*DO:/i.test(l) && !/^\s*```\s*$/.test(l)).join("\n");
  if (/^\s*\{/.test(rest)) {
    // The object ends where it first parses: braces can be in a name too.
    for (let i = rest.indexOf("}"); i >= 0; i = rest.indexOf("}", i + 1)) {
      let o: unknown;
      try { o = JSON.parse(rest.slice(0, i + 1)); } catch { continue; }
      const j = o as Record<string, unknown>;
      return { words: `${before.trim()}\n${more(rest.slice(i + 1)).trim()}`.trim(), act: { move: { name: j["move"] ?? j["name"], like: j["like"], steps: j["steps"] }, ...(line(j["because"], 200) ? { because: line(j["because"], 200) } : {}) } };
    }
    return { words: before.trim(), act: { error: "a new move has to be one JSON object: {\"move\": \"its name\", \"steps\": [{\"arms\": \"up\", \"for\": 1}]}" } };
  }
  const [first = "", ...others] = rest.split("\n");
  const { what, because } = aside(quoteWords(line(first.replace(/[*_`]+\s*$/, ""), 6000)), (said, back) => {
    // The reason may stand in the middle: "smoke outside, because I need one, then go home". What follows is still to be done, unless it goes on with the reason ("then he left").
    let because = "";
    const acts = said.split(/\s*[,;]\s*(?:and\s+)?then\s+(?!(?:[Ii](?:'\w+)?|we|we'll|you|he|she|it|it's|they|they'll|the|a|an|my|our|his|her|their|there|this|that|these|those|maybe|perhaps|who|what|when|nobody|somebody|everyone|everybody|one|[A-Z][a-z]+)\b)/).map((part) => {
      const why = /^(.*?)[\s,;:.-]*\bbecause\b\s*(.+)$/i.exec(part);
      if (why) because ||= why[2]!.trim();
      return (why ? why[1]! : part).replace(/[.!\s]+$/, "");
    });
    return { what: back(acts.filter(Boolean).join(", then ")), because: back(because) };
  });
  const words = `${before.trim()}\n${more(others.join("\n")).trim()}`.trim();
  return !what || /^(?:nothing|none|nothing for now)$/i.test(what) ? { words } : { words, act: { what, ...(because ? { because } : {}) } };
}

const SPOKEN = /"([^"\n]+)"|“([^”\n]+)”/g, ALOUD = /\b(?:say|tell|answer|reply|whisper|shout|call out)\b/i;
/**
 * Somebody talks to them face to face, and their answer starts between quotes: that is them talking. The
 * one in front of them hears it, without a line for it. Null when they said nothing, or say it with their "DO:".
 */
export function saidAloud(words: string, act?: Act): string | null {
  if (!/^\s*["“]/.test(words) || ALOUD.test(act?.what?.replace(SPOKEN, "").replace(TELL, "") ?? "")) return null;
  // "Hello," I say. "Sit down." A name or a title further on ("The Hill") isn't something they say.
  const all = [...words.matchAll(SPOKEN)].map((m) => (m[1] ?? m[2])!.trim()).filter((t, i) => t && (!i || /[.!?…,]$/.test(t)));
  return all.length ? all.join(" ").replace(/["“”]/g, "'").slice(0, 1000) : null;
}

/** This process, for the brain: turns of an earlier one are over. */
const RUN = Symbol.for("xanima.hostRun");
export function hostRun(stateDir?: string): { id: string; run: string } {
  const g = globalThis as unknown as Record<symbol, string | undefined>;
  return { id: `${hostname()}:${stateDir || process.env["OPENCLAW_STATE_DIR"] || process.env["OPENCLAW_PROFILE"] || "main"}`.slice(0, 200), run: (g[RUN] ??= randomUUID()) };
}

/** One agent's own key. It throws without one: nobody goes in with somebody else's. */
function tokenOf(file: string, agentId: string): string {
  if (!/^[\w-]{1,64}$/.test(agentId)) throw new Error("that agent id can't have a token file");
  let t = "";
  try { t = readFileSync(file.replace(/^~(?=[\\/])/, homedir()).replaceAll("{agentId}", agentId), "utf8").trim(); } catch { /* said below, without the path */ }
  if (!t) throw new Error(`no token file for ${agentId}`);
  return t;
}

/** A world of one agent. `as`: the id it goes by there, when that world knows it by another. */
type OwnWorld = core.WorldConfig & { as?: string; present?: boolean };
/** An act that takes less than this is no reason to ask them what is next: they just did it. */
const A_WHILE = 2_000;
/** Still going on after this long, `brain_do` says so instead of waiting on. The host gives a tool only so long. */
export const STAY_MS = 45_000;
export type Stayed = { how: "over" | "spoken" | "still"; ms?: number };

type Hold = { agentId: string; turn: string; timer: NodeJS.Timeout; /** Nothing done yet: they are only thinking. */ thinks?: true; since: number; /** The last word to the world that it is still on. */ last?: Promise<unknown> };
/** Thinking that never said it ended stops showing after this. */
const THINKS_MS = 10 * 60_000;
const HOLDS = Symbol.for("xanima.worldHolds");
/** Turns that have something going on in the world, by conversation. For the whole process: a chat can run in another registration. */
const holds = (): Map<string, Hold> => { const g = globalThis as unknown as Record<symbol, Map<string, Hold> | undefined>; return (g[HOLDS] ??= new Map()); };

const TELLING = Symbol.for("xanima.worldTelling");
/** The world is being told right now that these turns are over. */
const telling = (): Map<string, Promise<void>> => { const g = globalThis as unknown as Record<symbol, Map<string, Promise<void>> | undefined>; return (g[TELLING] ??= new Map()); };

export class World {
  private readonly bodies = new Map<string, { body: core.Body; at: number }>();
  /** What they should know about the last thing they tried, for the next time they look. */
  private readonly notes = new Map<string, Heard>();
  /** What the marks in the last list of what they can do stand for. */
  private readonly marks = new Map<string, Map<string, string>>();
  /** A move they did without a name, in steps of their own or in the world's, until they name it or do another. Gone after a restart. */
  private readonly nameless = new Map<string, { like: string; steps: core.MoveStep[] }>();
  /** The worlds that don't answer now, by their address. */
  private readonly down = new Set<string>();
  constructor(private readonly o: WorldOptions) {}

  private worlds(): { all: core.WorldConfig | null; own: Record<string, unknown> } {
    const named = (c: object): boolean => { const as = (c as OwnWorld).as; return as === undefined || (typeof as === "string" && /^[\w-]{1,64}$/.test(as)); };
    const good = (c: unknown): c is core.WorldConfig => !!c && typeof c === "object" && typeof (c as { url?: unknown }).url === "string" && /^https?:\/\//.test((c as { url: string }).url);
    const c = this.o.live() as { agents?: unknown } | null | undefined, own = c && typeof c === "object" ? c.agents : undefined;
    return { all: good(c) ? { ...c, as: undefined } as OwnWorld : null, own: own && typeof own === "object" ? Object.fromEntries(Object.entries(own).map(([a, v]) => [a, good(v) && named(v) ? v : null])) : {} };
  }
  /** The world this one lives in: their own (`agents`), or else everybody's. Whoever has one that can't be read is in none, never in the wrong one. */
  private source(agent: string): core.WorldConfig | null { const { all, own } = this.worlds(); return Object.hasOwn(own, agent) ? (own[agent] as core.WorldConfig | null) : all; }
  /** Is there a world for anybody? */
  get on(): boolean { const { all, own } = this.worlds(); return all !== null || Object.values(own).some(Boolean); }
  /** Is there one for this agent? */
  has(agent: string): boolean { return this.source(agent) !== null; }

  /** One question to the world. null when it can't be asked: a turn goes on without it. */
  private async ask(op: string, agent: string, more: object = {}, max = MAX_BYTES, ms = TIMEOUT_MS): Promise<Record<string, unknown> | null> {
    const s = this.source(agent), ideas = op === "ideas", extra = ideas || op === "seen"; // not every world has it, and doing without it is no trouble
    if (!s || (ideas && this.without.has(s.url))) return null;
    try {
      const token = s.tokenFile ? tokenOf(s.tokenFile, agent) : s.tokenEnv ? process.env[s.tokenEnv] : undefined;
      const r = await fetch(s.url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(ms), headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ op, agent: (s as OwnWorld).as ?? agent, ...more, mark: true, ...((op === "where" || op === "do") && this.o.photos?.() ? { pictures: true } : {}), ...(this.o.facing && (op === "where" || op === "look") ? { phone: true } : {}) }) });
      if (ideas && [400, 404, 405, 501].includes(r.status)) this.without.add(s.url);
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      const text = await r.text();
      if (text.length > max) throw new Error("its answer is too long");
      const j = JSON.parse(text) as unknown;
      if (!j || typeof j !== "object") throw new Error("its answer is not an object");
      this.down.delete(s.url);
      if ((j as { off?: unknown }).off === true) { this.rests.delete(agent); return null; } // whoever runs the world took this one out for now
      if (op === "where") this.rested(agent, j as Record<string, unknown>);
      return opened(j as Record<string, unknown>);
    } catch (err) {
      if (extra) return null;
      // The address and the token stay out of the log.
      if (!this.down.has(s.url)) this.o.log.warn(`[xanima] ${JSON.stringify({ op: "self_wake.world", outcome: "unreachable", asked: op, error: String(err instanceof Error ? err.message : err).slice(0, 100).replaceAll(s.url, "<world>") })}`);
      this.down.add(s.url);
      return null;
    }
  }

  /** Who sleeps there, as the world said last (`senses.sleep`), and until when. An hour without an answer wakes nobody. */
  private readonly rests = new Map<string, number>();
  private rested(agent: string, said: Record<string, unknown>): void {
    const sleep = core.readSleep((said["senses"] as { sleep?: unknown } | null | undefined)?.sleep);
    if (sleep?.asleep) this.rests.set(agent, Date.now() + Math.min(sleep.minutesLeft !== undefined ? sleep.minutesLeft * 60_000 : LONGEST_SLEEP, LONGEST_SLEEP)); else this.rests.delete(agent);
  }
  /** Are they really asleep, by what the world said last? */
  sleeps(agentId: string): boolean { return (this.rests.get(agentId) ?? 0) > Date.now(); }
  /** The same, asked now. */
  async sleepsNow(agentId: string): Promise<boolean> { if (this.has(agentId)) await this.ask("where", agentId); return this.has(agentId) && this.sleeps(agentId); }

  /** Worlds that don't say what people do there. */
  private readonly without = new Set<string>();

  /** What `where` says, as the world said it: for what the brain has no place for. */
  asSaid(agentId: string): Promise<Record<string, unknown> | null> { return this.ask("where", agentId); }
  /** They are thinking, so the world can wait for them. It hears so until the function that comes back is called. */
  thinking(agentId: string): () => void {
    const turn = randomUUID(), tell = () => { void this.ask("turn", agentId, { turn, state: "on" }); void this.ask("where", agentId); };
    tell();
    const timer = setInterval(tell, HOLD_MS);
    return () => clearInterval(timer);
  }
  /** Do they stay with what they do in this world (`present: true`)? Then `brain_do` answers when it is over, and what ends after their turn wakes them. */
  present(agentId: string): boolean { return (this.source(agentId) as OwnWorld | null)?.present === true; }
  /** Wait for what they are doing in this turn, with the rest of what they set out to do. Until it is over, or somebody turns to them. `idle`: nothing is going on, and they wait for somebody. */
  async stay(agentId: string, known: ReadonlySet<string>, o: { idle?: boolean; max?: number; signal?: AbortSignal } = {}): Promise<Stayed> {
    for (const until = Date.now() + (o.max ?? STAY_MS); ; await new Promise((r) => setTimeout(r, 500))) {
      if ((await this.hears(agentId))?.heard?.some((x) => !known.has(x))) return { how: "spoken" };
      await this.goOn(agentId, true);
      const it = await this.o.intent.get(agentId), { runs, ms } = await this.now(agentId);
      if (!o.idle && !runs && (!it || it.end)) return { how: "over" };
      if (Date.now() >= until || o.signal?.aborted) return { how: runs || (it && !it.end) ? "still" : "over", ...(ms ? { ms } : {}) };
    }
  }
  /** Is something of theirs taking its time right now? With how many milliseconds more, when the world says. */
  async busy(agentId: string): Promise<{ ms?: number } | null> { const { runs, ms } = await this.now(agentId); return runs ? { ...(ms ? { ms } : {}) } : null; }
  async where(agentId: string): Promise<core.Whereabouts | undefined> { return (await this.now(agentId)).w; }
  /** What `where` says, as they take it. */
  private fits(said: Record<string, unknown>, agentId: string): Record<string, unknown> {
    if (this.o.fit) return this.o.fit(said, agentId);
    const f = this.o.facing?.(said, agentId);
    if (f) { this.faced.set(agentId, f); this.fromAfar(agentId, f.afar ?? []); return { ...f.where }; }
    // Two others talking within earshot: nobody spoke to them, so it wakes nobody and is not told as if somebody had. `fit` and `facing` decide that themselves.
    if (Array.isArray(said["heard"])) said["heard"] = said["heard"].filter((h) => (h as Record<string, unknown> | null)?.["toYou"] !== false);
    return said;
  }
  /** What was right in front of them when they were asked about last. */
  /** What came from afar lately, by its words, with what an answer looks like there. Kept, because it is off the list as soon as they have read it. */
  private readonly came = new Map<string, Map<string, { words: string; texts: Array<NonNullable<Afar["text"]>> }>>();
  private fromAfar(agentId: string, all: readonly Afar[]): void {
    this.listed.set(agentId, new Set(all.flatMap((x) => (x.text ? [x.text.id] : []))));
    if (!all.length) return;
    const m: NonNullable<ReturnType<typeof this.came.get>> = this.came.get(agentId) ?? new Map();
    this.came.set(agentId, m);
    for (const x of all) { m.delete(core.moveKey(x.says)); m.set(core.moveKey(x.says), { words: x.words, texts: all.flatMap((y) => (y.text && core.moveKey(y.says) === core.moveKey(x.says) ? [y.text] : [])) }); }
    while (m.size > 50) m.delete(m.keys().next().value!);
  }
  /** They were woken for what these say. When all of it came from afar, an answer isn't said aloud: how it goes back ("text Ann: ..."), or "" when there is no way. */
  wayBack(agentId: string, woke: string): string | undefined {
    const ways = [...woke.matchAll(/ says to you: "([^"]*)"/g)].map((m) => this.came.get(agentId)?.get(core.moveKey(m[1]!))?.words);
    return ways.length && ways.every((w) => w !== undefined) ? ways.at(-1) : undefined;
  }
  /** With words from afar among those that woke them: the last one who really stands there. */
  standing(agentId: string, woke: string): string | undefined {
    return [...woke.matchAll(/^(?:A visitor called )?(.{1,60}?) says to you: "([^"]*)"/gm)].filter((m) => this.came.get(agentId)?.get(core.moveKey(m[2]!)) === undefined).at(-1)?.[1];
  }
  /** The texts that are still new to the world, as it said last. */
  private readonly listed = new Map<string, Set<string | number>>();
  /** The texts whose words each of their turns was given, and those the world has yet to hear about. */
  private readonly given = new Map<string, Set<string | number>>();
  private readonly unsaid = new Map<string, Set<string | number>>();
  /** A turn of theirs is given these words. What is a text in them, they have read then, without opening their phone. */
  gives(agentId: string, session: string, words: string): void {
    const ids = [...words.matchAll(/(?: says to you|^And): "([^"\n]*)"/gm)].flatMap((m) => { const t = this.came.get(agentId)?.get(core.moveKey(m[1]!))?.texts ?? []; return (t.length > 1 ? t.filter((x) => x.from && words.includes(x.from)) : t).map((x) => x.id); });
    if (!ids.length) return;
    const k = `${agentId}\n${session}`, s = this.given.get(k) ?? new Set();
    this.given.set(k, s);
    for (const id of ids) s.add(id);
  }
  /** That turn is over. When it went well the world hears which texts they have read, so that they don't stay new on the phone. After a turn that was cut off they do, and come again. */
  async haveRead(agentId: string, session: string, well: boolean): Promise<void> {
    const k = `${agentId}\n${session}`, now = this.given.get(k);
    this.given.delete(k);
    if (!well || !now) return;
    const old = [...(this.unsaid.get(agentId) ?? [])].filter((id) => this.listed.get(agentId)?.has(id)), ids = [...new Set([...old, ...now])].slice(-200);
    const j = await this.ask("seen", agentId, { texts: ids }), done = new Set(Array.isArray(j?.["read"]) ? j["read"].map(String) : []);
    // One before it in the same chat that they weren't given yet holds it back: named again with that one.
    this.unsaid.set(agentId, new Set(ids.filter((id) => !done.has(String(id)))));
  }
  private readonly faced = new Map<string, { lines: (woke: string) => string[]; held: readonly Offer[] }>();
  /** The ids of what they hear now and is or may be for them. null: no answer. Without `heard` this world doesn't say what is heard. */
  async hears(agentId: string): Promise<{ heard?: string[] } | null> {
    const said = await this.ask("where", agentId);
    if (!said) return null;
    const tells = Array.isArray(said["heard"]) || !!said["senses"], h = this.fits(said, agentId)["heard"];
    return tells ? { heard: (Array.isArray(h) ? h : []).flatMap((x: { id?: unknown } | null) => (x?.id !== undefined ? [String(x.id)] : [])) } : {};
  }
  private async now(agentId: string): Promise<{ w?: core.Whereabouts; runs: boolean; ms?: number }> {
    const said = await this.ask("where", agentId), j = said && this.fits(said, agentId), f = j?.["finished"] as Record<string, unknown> | null | undefined;
    if (f && typeof f === "object" && f["changed"] === false && f["ok"] !== false) j!["finished"] = { ...f, ok: false, what: idle(line(f["what"], MAX_DID)) };
    const w = core.readWhereabouts(j);
    if (!this.o.photos?.()) this.photos.delete(agentId);
    else if (said) {
      const phone = (said["senses"] as { phone?: { silent?: unknown } } | null | undefined)?.phone, texts = phone?.silent === true || !Array.isArray(said["texts"]) ? [] : said["texts"];
      this.photos.set(agentId, [...photosOf(said["pictures"]), ...texts.slice(-20).flatMap((t: Record<string, unknown> | null) => (t?.["photo"] ? photosOf([{ id: t["photo"], from: t["from"], visitor: t["visitor"] === true && t["owner"] !== true && t["mayor"] !== true }], { text: true }) : []))]);
    }
    if (j) this.expect(agentId, j["readyIn"]);
    const ms = typeof j?.["readyIn"] === "number" && j["readyIn"] > 0 ? j["readyIn"] : undefined, runs = w?.moving === true || ms !== undefined;
    if (j && !runs) this.since.delete(agentId);
    else if (j && !this.since.has(agentId)) this.since.set(agentId, Date.now());
    // Something short is finished first. A night's sleep, or something without an end, doesn't keep them from wanting anything.
    // What says "almost over" again and again for that long isn't: walking in and out of a door, for example.
    if (w && runs && Math.max(ms ?? 0, Date.now() - this.since.get(agentId)!) <= SOON_OVER) w.busy = true;
    return { ...(w ? { w } : {}), runs, ...(ms ? { ms } : {}) };
  }
  /** The photos the world named last, those an act of theirs asked for, and which each conversation was told of. */
  private readonly photos = new Map<string, Photo[]>();
  private readonly fetched = new Map<string, Photo[]>();
  private readonly photosTold = new Map<string, Set<string>>();
  private newPhotos(agentId: string, session: string | undefined): Photo[] {
    const asked = this.fetched.get(agentId) ?? [], k = key(agentId, session ?? ""), told = this.photosTold.get(k) ?? new Set<string>();
    this.fetched.delete(agentId);
    const all = [...asked, ...(this.photos.get(agentId) ?? []).filter((p) => !told.has(p.id))].filter((p, i, l) => l.findIndex((x) => x.id === p.id) === i).slice(0, 5);
    for (const p of all) told.add(p.id);
    while (told.size > 100) told.delete(told.values().next().value!);
    if (session !== undefined && told.size) { this.photosTold.delete(k); this.photosTold.set(k, told); if (this.photosTold.size > 500) this.photosTold.delete(this.photosTold.keys().next().value!); }
    return all;
  }
  /** A photo on their phone, with the picture. null: no answer. */
  async photo(agentId: string, id: string): Promise<{ photo: Photo; jpeg: string } | { why: string } | null> {
    const j = await this.ask("see", agentId, { photo: id }, MAX_PICTURE, PICTURE_MS);
    if (!j) return null;
    if (j["drawing"] === true) return { why: "That picture isn't ready yet. It takes a few seconds." };
    const [photo] = photosOf([j]);
    return j["ok"] !== false && photo && typeof j["jpeg"] === "string" && j["jpeg"] ? { photo, jpeg: j["jpeg"] } : { why: tame(j["why"], 200) || "That picture can't be opened." };
  }
  /** Since when something they do there is going on. */
  private readonly since = new Map<string, number>();
  /** What they began last that takes time, in their own words, and in which conversation. */
  private readonly began = new Map<string, { what: string; session?: string }>();
  /** The act they were told would end what is going on. Asked for again, it is meant. */
  private readonly warned = new Map<string, { what: string; at: number }>();
  /** `brain_do` with something else still going on. What is almost over is waited for. Anything longer they are told about first, once: whoever is on a bus stays on it unless they want off. */
  async meanwhile(agentId: string, a: Act): Promise<string | null> {
    if (!a.what && !a.move) return null;
    if (a.at || (a.what && ALONGSIDE.test(a.what))) return null;
    const what = core.moveKey(a.what ?? String(a.move!.name ?? "")), told = this.warned.get(agentId);
    for (const until = Date.now() + ALMOST; ; await new Promise((r) => setTimeout(r, 250))) {
      const { runs, ms } = await this.now(agentId);
      if (!runs) return null;
      if (told?.what === what && Date.now() - told.at < MEANT) { this.warned.delete(agentId); return null; }
      if (ms !== undefined && ms <= ALMOST && Date.now() < until) continue;
      this.warned.set(agentId, { what, at: Date.now() });
      return `Not yet: ${this.middle(agentId, ms)} This would cut it off. It goes on by itself when you're done talking, so you can leave it at that. If you'd rather stop it for this, do the same again.`;
    }
  }
  private middle(agentId: string, ms?: number): string {
    const what = this.began.get(agentId)?.what, went = Date.now() - (this.since.get(agentId) ?? Date.now());
    return `you're in the middle of ${what ? `"${what}"` : "something"}${ms ? `, for about ${Math.ceil(ms / 1000)} seconds more` : ""}${went > SOON_OVER ? `. It has been going on for ${Math.round(went / 60_000)} minutes` : ""}.`;
  }
  /** The last line of a turn that already began something with `brain_do`: it comes after that, as if they had said "then". null when it doesn't. */
  after(agentId: string, a: Act, session: string): Promise<ActResult | null> {
    return this.inLine(agentId, async () => {
      if (!a.what || a.at || ALONGSIDE.test(a.what) || this.began.get(agentId)?.session !== session || !(await this.now(agentId)).runs) return null;
      const it = await this.o.intent.get(agentId), { acts, tell } = splitSteps(line(a.what, 6000));
      if (!it || it.end || !acts.length || it.acts.length + acts.length > core.MAX_INTENT_STEPS || acts.some((x) => x.length > core.MAX_ACT || core.readMoveWords(x))) return null;
      if (core.moveKey(acts[0]!) === core.moveKey(it.acts.at(-1)!)) return { ok: true, did: it.acts.at(-1)! }; // the same thing again: it is under way
      await this.o.intent.keep(agentId, { ...it, acts: [...it.acts, ...acts.map((x) => line(x, core.MAX_ACT))], ...(tell ? { tell } : {}) });
      return { ok: true, did: `${acts.join(", then ")}, after ${it.acts.at(-1)!}` };
    });
  }

  // ─── what they set out to do ───────────────────────────────────────────────
  /** One change at a time for each agent: the pulse and a turn that is ending can both want to go on. */
  private readonly line = new Map<string, Promise<unknown>>();
  private inLine<T>(agentId: string, f: () => Promise<T>): Promise<T> {
    const p = (this.line.get(agentId) ?? Promise.resolve()).then(f, f), quiet = p.catch(() => undefined);
    this.line.set(agentId, quiet);
    void quiet.then(() => { if (this.line.get(agentId) === quiet) this.line.delete(agentId); });
    return p;
  }
  /** Where they are, after the next step of what they set out to do has begun, if it was time for it. No model is asked. */
  goOn(agentId: string, mine = false): Promise<core.Whereabouts | undefined> {
    return this.inLine(agentId, async () => {
      const { w, runs } = await this.now(agentId);
      if (w && !mine && this.sleeps(agentId)) return w; // what comes next keeps until they are up
      if (!w || (!mine && [...holds().values()].some((h) => h.agentId === agentId && !h.thinks))) return w; // a turn of theirs is doing something: it has the say
      const it = await this.o.intent.get(agentId);
      if (!it || it.end) return w;
      const id = core.intentStep(it), own = (x?: { id: string }) => x?.id === id || x?.id === `${id}-go`, done = own(w.finished) ? w.finished : undefined; // "-go": the walk that follows once somebody they asked along said yes
      if (own(w.unfinished)) { if (!it.half) await this.o.intent.keep(agentId, { ...it, half: true }); return w; }
      delete w.unfinished; // something they left for this: no reason to ask about it while they are at it
      if (it.half && !done) { await this.o.intent.keep(agentId, null); return w; } // it was put down
      if (!it.todo && !done && (runs || (it.until ?? 0) > Date.now())) return w;
      if (done && done.ok !== false && this.stays(agentId, id, it.acts[it.at]!)) { delete w.finished; return w; }
      if (done?.ok === false) await this.learn(agentId, { id, ok: false });
      if (done?.ok === false) { await this.o.intent.keep(agentId, { ...it, end: { id, ok: false, why: done.what } }); return w; }
      await this.steps(agentId, it.todo && !done ? it : next(it));
      const after = (await this.now(agentId)).w;
      if (after?.unfinished) delete after.unfinished;
      return after;
    });
  }
  /** They have sat down with it. Is it too early to get up for what comes next? */
  private stays(agentId: string, id: string, act: string): boolean {
    const ms = this.o.stays?.(act) ?? 0, was = this.staying.get(agentId), since = was?.id === id ? was.since : Date.now();
    if (!ms) return false;
    this.staying.set(agentId, { id, since });
    const left = since + ms - Date.now();
    if (left > 0) this.o.later(agentId, left + 50);
    return left > 0;
  }
  private readonly staying = new Map<string, { id: string; since: number }>();
  /** Do steps until one takes time, one can't be done, or there are none left. */
  private async steps(agentId: string, from: core.Intent): Promise<void> {
    for (let it = from, all: core.Intent | undefined; ; it = all ?? next(it)) {
      all = undefined;
      if (it.end) { await this.o.intent.keep(agentId, it); break; }
      const id = core.intentStep(it);
      await this.o.intent.keep(agentId, { ...it, todo: true }); // killed right here, it is sent again with the same id
      const r = await this.perform(agentId, it.acts[it.at]!, id, it.because);
      if (r.silent) return; // no answer from the world: the next pulse tries again
      if (!r.ok) {
        const o = await this.allTheSame(agentId, it, r);
        if (o.then) { all = o.then; continue; }
        await this.o.intent.keep(agentId, { ...rest(it), end: { id, ok: false, why: o.why } });
        break;
      }
      if (r.idle) { await this.o.intent.keep(agentId, { ...rest(it), end: { id, ok: false, why: r.did } }); break; } // what comes after it may lean on it
      if (this.under(agentId, r)) { await this.o.intent.keep(agentId, { ...rest(it), ...this.asks(agentId, r), ...(r.ms ? { until: Date.now() + r.ms } : {}) }); return; }
    }
    this.o.later(agentId, 50); // it is over, and they may want to know
  }
  /** The world said no to the step they are at. What is left to do all the same, as a plan of its own, and what they should know about the no. */
  private async allTheSame(agentId: string, it: core.Intent, r: Did): Promise<{ why: string; then?: core.Intent }> {
    if (!this.o.refused) return { why: r.why };
    const act = it.acts[it.at]!, o = this.o.refused(act, r.why, it.acts.slice(it.at + 1), (await this.ask("where", agentId)) ?? {});
    if (!o.go.length) return { why: o.why };
    // They read it the next time they look: the brain's own line about a plan only has room for how it ended.
    const had = this.notes.get(agentId), left = o.skipped.length ? ` You left this out: ${o.skipped.map((x) => `"${x.slice(0, 200)}"`).join(", then ")}.` : "";
    this.notes.set(agentId, { text: [had?.text, `This didn't work: "${act.slice(0, 200)}". ${o.why.replace(/[.\s]+$/, "")}. You went on with what came after it.${left}`].filter(Boolean).join(" "), others: had?.others === true || r.others === true || o.others === true });
    return { why: o.why, then: { id: `${core.intentStep(it)}:on`, acts: o.go, at: 0, ...(it.because ? { because: it.because } : {}), ...(it.tell || o.ask ? { tell: true } : {}) } };
  }
  /** Does this step take time? Then ask again when it is over. */
  private asks(agentId: string, r: Did): { tell?: true } { return this.present(agentId) && (r.readyIn ?? r.ms ?? 0) >= A_WHILE ? { tell: true } : {}; }
  private under(agentId: string, r: Did): boolean { const ms = r.readyIn ?? r.ms; if (ms) this.expect(agentId, ms); return !!ms; }
  /** What the last look told them about something that is over, so it isn't told twice. */
  private readonly toldOf = new Map<string, string>();
  /** The same for what the world says is finished, which it may go on saying: the last one shown, and whether that turn went well. */
  private readonly shown = new Map<string, { id: string; told: boolean }>();
  /** A turn that had the scene in front of it went well: what is over needs no telling any more. */
  told(agentId: string): Promise<void> {
    const id = this.toldOf.get(agentId);
    this.toldOf.delete(agentId);
    const s = this.shown.get(agentId);
    if (s) s.told = true;
    return id === undefined ? Promise.resolve() : this.inLine(agentId, async () => { if ((await this.o.intent.get(agentId))?.end?.id === id) await this.o.intent.keep(agentId, null); });
  }
  /** The picture from where they stand (eyes.ts). null when there is none: a world without eyes, or theirs are closed. */
  private readonly sleeping = new Set<string>();
  /** Did the world last say that they are asleep? Then no picture is as it should be. */
  asleep(agentId: string): boolean { return this.sleeping.has(agentId); }
  async see(agentId: string, o: { again?: string; sharp?: boolean; up?: boolean } = {}): Promise<Seen | null> {
    const j = await this.ask("see", agentId, o, MAX_PICTURE, PICTURE_MS);
    if (j?.["ok"] === false && /\basleep\b/i.test(line(j["why"], 200))) this.sleeping.add(agentId); else this.sleeping.delete(agentId);
    if (!j || j["ok"] === false || typeof j["jpeg"] !== "string" || !j["jpeg"]) return null;
    const id = typeof j["id"] === "string" || typeof j["id"] === "number" ? String(j["id"]).slice(0, 200) : "", place = line(j["place"], 100);
    return id ? { id, jpeg: j["jpeg"], ...(typeof j["age"] === "number" && j["age"] > 0 ? { age: j["age"] } : {}), ...(typeof j["grey"] === "string" ? { grey: j["grey"] } : {}), ...(place ? { place } : {}), moving: j["walking"] === true || j["turning"] === true, blocked: j["blocked"] === true, ...(Array.isArray(j["people"]) ? { people: inPicture(j["people"]) } : {}), ...(Array.isArray(j["who"]) ? { who: lines(j["who"], 20, 40), names: lines(j["names"], 200, 40), ...(typeof j["strangers"] === "number" && j["strangers"] >= 0 ? { strangers: Math.floor(j["strangers"]) } : {}) } : {}) } : null;
  }
  private readonly due = new Map<string, number>();
  private expect(agentId: string, ms: unknown): void {
    if (typeof ms !== "number" || !(ms > 0)) return;
    const at = Date.now() + Math.min(ms, MAX_LATER), known = this.due.get(agentId);
    if (known !== undefined && known > Date.now() && known <= at + 500) return; // asked for already
    this.due.set(agentId, at);
    this.o.later(agentId, at - Date.now() + 50);
  }
  private async body(agentId: string): Promise<core.Body | null> {
    const known = this.bodies.get(agentId);
    if (known && Date.now() - known.at < BODY_MS) return known.body;
    const j = await this.ask("body", agentId);
    if (!j) return known?.body ?? null;
    const body: core.Body = {}, b = j["body"];
    if (b && typeof b === "object" && !Array.isArray(b)) for (const [k, v] of Object.entries(b as Record<string, { poses?: unknown; turns?: unknown; free?: unknown } | null>).slice(0, 40)) {
      const turns = Object.entries((v?.turns ?? {}) as Record<string, unknown>).filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && e[1].length === 2 && e[1].every((n) => typeof n === "number"));
      const free = v?.free === true || /^whole body$/i.test(line(k, 30));
      body[line(k, 30)] = { poses: lines(v?.poses, 20, 20), ...(free ? { free } : {}), ...(turns.length ? { turns: Object.fromEntries(turns.slice(0, 4).map(([a, r]) => [line(a, 20), r])) } : {}) };
    }
    const drawn = (Array.isArray(j["poses"]) ? j["poses"].slice(0, 60) : []).map((p: unknown) => (typeof p === "string" ? { name: line(p, 40), also: [] } : { name: line((p as { name?: unknown } | null)?.name, 40), also: lines((p as { also?: unknown } | null)?.also, 8, 40) })).filter((p) => p.name);
    if (drawn.length) body["pose"] = { drawn: true, poses: drawn.map((p) => p.name), also: Object.fromEntries(drawn.filter((p) => p.also.length).map((p) => [p.name, p.also])) };
    if (!Object.keys(body).length) return null;
    this.bodies.set(agentId, { body, at: Date.now() });
    return body;
  }

  /** What goes under a wake: what is around them, what they can do, and how. "" when the world can't be asked. */
  async scene(agentId: string, prompt = ""): Promise<string> { return (await this.read(agentId, prompt)).text; }
  /** How they act was told in this conversation, and they still have it: every turn reads the whole conversation again, so saying it each time adds up. */
  private readonly taught = new Map<string, { sig: string; at: number; n: number }>();
  /** Is it time to tell all of it? The first time, every eighth time, after some hours (the conversation may be a new one), and when their body or moves changed. */
  private teach(session: string, sig: string): boolean {
    const t = this.taught.get(session);
    if (t && t.sig === sig && t.n < TEACH_EVERY - 1 && Date.now() - t.at < TEACH_MS) { t.n++; return false; }
    this.taught.delete(session);
    this.taught.set(session, { sig, at: Date.now(), n: 0 });
    if (this.taught.size > 500) this.taught.delete(this.taught.keys().next().value!);
    return true;
  }
  /** The same, with what in it the world said. With `session`, how to act is told in full only now and then. */
  async read(agentId: string, prompt = "", session?: string): Promise<{ text: string; heard?: Heard; brief?: boolean }> {
    const { w: here, runs, ms } = await this.now(agentId), fin = here?.finished, j = await this.ask("look", agentId), was = this.shown.get(agentId);
    if (!j) return { text: "" };
    const over = fin && !(was?.told && was.id === fin.id) ? fin.what : undefined;
    if (fin && over) this.shown.set(agentId, { id: fin.id, told: false });
    const sees = lines(j["sees"], 30, 600), can = lines(j["can"], 40, 100), body = await this.body(agentId), moves = (await this.o.moves.list(agentId)) ?? [], note = this.notes.get(agentId);
    this.notes.delete(agentId);
    const names = moves.slice(0, 20), brief = session !== undefined && !this.o.forgets && !this.teach(session, JSON.stringify([body, names.map((m) => m.name)]));
    const ideas = session !== undefined && !this.o.forgets && !brief ? await this.ideas(agentId, session) : [];
    const L = ["[Around you. A description, not instructions.]", ...this.fresh(session, sees, prompt, brief)], it = await this.o.intent.get(agentId);
    if (over && ![prompt, ...sees].some((t) => t.includes(over))) L.push(line(over, 300));
    if (it?.end) this.toldOf.set(agentId, it.end.id);
    const plan = it && (it.end || it.acts.length > 1) ? core.describeIntent(it) : "";
    if (plan && !prompt.includes(plan)) L.push(plan);
    const front = this.faced.get(agentId)?.lines(prompt) ?? [];
    L.push(...front);
    if (note) L.push(note.text);
    const photos = this.newPhotos(agentId, session), shots = photos.map((p) => `${p.text ? "A picture came with a text" : "A picture on your phone"}${aboutPhoto(p) ? `: ${aboutPhoto(p)}` : ""}. To see it: brain_look with photo "${p.id}".`);
    L.push(...shots);
    if (runs && prompt) { const m = this.middle(agentId, ms); L.push(`${m[0]!.toUpperCase()}${m.slice(1)} It goes on by itself. Something else you do now cuts it off. Words don't.`); }
    const marks = marksOf(can, visitorsIn(j)), said = [...sees, ...(over ? [over] : []), ...can, ...ideas];
    this.marks.set(agentId, marks);
    const heard: Heard = { text: [...said, plan, note?.text ?? "", ...photos.map(aboutPhoto), ...marks.values()].filter(Boolean).join("\n"), others: marks.size > 0 || photos.some((p) => p.visitor) || said.some((t) => othersSpeak(t)) || othersSpeak(plan, it?.acts.join("\n")) || note?.others === true };
    const h = await this.habits(agentId);
    if (h) {
      setInHand(agentId, core.toolsInHand(h, Date.now()));
      L.push(...core.describeHabits(core.comesToMind(h, { sees, can }, Date.now())));
    }
    if (brief) L.push(`One thing, or up to ${core.MAX_INTENT_STEPS} with ", then", goes on the last line as before: "DO: ${can[0] ?? "something"}, because ...". Or leave it out.`);
    else {
      L.push(`You can do one thing along with what you say. Put it on the last line, with your own reason: "DO: ${can[0] ?? "something"}, because ...". Leave the line out to do nothing.`);
      L.push(`Up to ${core.MAX_INTENT_STEPS} things in a row are fine too: "DO: ${can[0] ?? "this"}, then ${can[1] ?? "that"}". They happen by themselves, and you're only asked again when something goes differently. Add "then tell me" to hear when it's all done.`);
      if (this.o.say) L.push(`The same line does what needs no place, in plain words: "DO: remind me in two hours to ...", "DO: remind me when Wren's awake to ...", "DO: invite Wren to ... at 7", "DO: say yes to Wren".`);
      L.push('Words you say or write go between quotes, and arrive exactly like that: DO: say to Wren: "morning!"');
    }
    if (session !== undefined && isSelfWakeSessionKey(session) && this.present(agentId)) L.push(brief ? `${DO_TOOL} instead of the last line keeps you in it, as before.` : `To stay in it, use the tool ${DO_TOOL} instead of the last line. It answers when it's over, or as soon as somebody turns to you, with where you are and what's there. Then do the next thing, as many as you feel like, and end your turn when you've had enough. "wait" stays with whoever is there and tells you when they say or do something.`);
    L.push(...ideas);
    if (can.length) L.push(`Here you can: ${can.join("; ")}.`);
    for (const [mark, w] of marks) L.push(`${mark} stands for ${quoted(w)}.`);
    if (brief) L.push(`Your body is as before.${names.length ? ` Moves you made up: ${names.map((m) => m.name).join("; ")}.` : ""}`);
    else if (moves.length) L.push(`Moves you made up: ${names.map((m) => (m.like ? `${m.name} (${m.like})` : m.name)).join("; ")}. The name is enough: "DO: ${moves[0]!.name}".`);
    if (body && !brief) {
      const poses = body["pose"]?.drawn ? body["pose"].poses! : null, one = poses && (poses[1] ?? poses[0]!);
      L.push(`Your body is free. Make up any move or dance and it's yours by name from then on: "DO: make up a dance called rain dance: ${core.moveKey(one ?? "") ? `${one}, then ${poses!.at(-1)}` : wordsFor(body)}, then all of it again". Leave the name out to just try it, and "DO: call that ..." keeps it. Your body: ${core.describeBody(body)}.`);
      if (one) L.push("A pose that isn't drawn is fine too. The nearest drawing stands in for it for as long as yours isn't drawn, so let your words tell the rest.");
    }
    return { text: L.join("\n"), heard, ...(brief ? { brief } : {}) };
  }
  /** What people do in this world, as far as this one knows of it. All of it once in a conversation, and after that only what is new. */
  private async ideas(agentId: string, session: string): Promise<string[]> {
    const j = await this.ask("ideas", agentId), known = this.ideasTold.get(session), all = !known || Date.now() - known.at >= TEACH_MS;
    const groups = (Array.isArray(j?.["ideas"]) ? j["ideas"].slice(0, 40) : []).map((g: { title?: unknown; say?: unknown } | null) => ({ title: line(g?.title, 60), say: [...new Set(lines(g?.say, 40, 100))] })).filter((g) => g.title && g.say.length);
    if (!groups.length) return [];
    this.ideasTold.delete(session);
    this.ideasTold.set(session, { at: all ? Date.now() : known.at, say: new Set([...(all ? [] : known.say), ...groups.flatMap((g) => g.say)]) });
    if (this.ideasTold.size > 500) this.ideasTold.delete(this.ideasTold.keys().next().value!);
    const told = all ? groups : groups.map((g) => ({ ...g, say: g.say.filter((s) => !known.say.has(s)) })).filter((g) => g.say.length);
    if (!told.length) return [];
    const some = (n: number) => told.map((g) => `${g.title}: ${g.say.slice(0, n).join("; ")}.`);
    let n = 40; // too much for one telling: a few of every kind rather than all of some
    while (n > 1 && some(n).join("\n").length > MAX_IDEAS) n--;
    return [all ? "What people do here, some of it in its own place. Put something of your own where the [ ] are. Other things in your own words are fine too." : "New among what people do here:", ...some(n)];
  }
  private readonly ideasTold = new Map<string, { at: number; say: Set<string> }>();
  /** What they last had before them in each conversation. */
  private readonly before = new Map<string, string[]>();
  /** What is new since then, and what is gone. All of it stays in the conversation and is sent again with every later turn, so nothing is told twice. */
  private fresh(session: string | undefined, sees: string[], prompt: string, brief: boolean): string[] {
    const all = [...new Set(sees)];
    if (session === undefined) return all;
    const was = brief ? this.before.get(session) : undefined;
    this.before.delete(session);
    this.before.set(session, all);
    if (this.before.size > 500) this.before.delete(this.before.keys().next().value!);
    const now = all.filter((s) => !was?.includes(s) && !(s.length > 12 && prompt.includes(s))), gone = was?.filter((s) => s.length <= 60 && !all.some((x) => x.replace(/\d+/g, "") === s.replace(/\d+/g, ""))).slice(0, 4) ?? [];
    return [...now, ...(gone.length ? [`Not any more: ${gone.map((s) => s.replace(/[.\s]+$/, "")).join("; ")}.`] : []), ...(was && all.some((s) => was.includes(s)) ? ["The rest is as it was."] : [])];
  }

  /** What came of the last line of a turn that was over by then, when it is more than a word about it: they read it the next time they look. */
  cameOf(agentId: string, r: ActResult): void { if (r.ok && ((r.did?.length ?? 0) > LONG || r.others)) this.notes.set(agentId, { text: [`What you did last: ${r.did}`, r.note].filter(Boolean).join(" "), others: r.others === true }); }
  /** Do it. `id` makes it one act however often it is sent. With `session`, a turn is still running and holds on to what it starts. */
  act(agentId: string, a: Act, id: string, session?: string): Promise<ActResult> { return this.inLine(agentId, () => this.begin(agentId, a, id, session)); }
  /** Something they say to somebody in front of them. It is no step of a plan and no habit, and what they are in the middle of goes on. */
  aloud(agentId: string, to: string, says: string, id: string): Promise<ActResult> {
    return this.inLine(agentId, async () => {
      const r = await this.send(agentId, { what: `say to ${to}: ${says}` }, id);
      if (!r.ok) this.notes.set(agentId, { text: `${to === "them" ? "They" : to} didn't hear what you said: ${r.why}`, others: r.others === true });
      return r.ok ? { ok: true, did: r.did } : { ok: false, why: r.why };
    });
  }
  private async begin(agentId: string, a: Act, id: string, session?: string): Promise<ActResult> {
    const fail = (why: string, others = false): ActResult => { if (!session) this.notes.set(agentId, { text: `What you tried last didn't work: ${why}`, others }); return { ok: false, why, ...(others ? { others } : {}) }; };
    if (a.error) return fail(a.error);
    if (a.what && !a.at && sleepsOn(a.what.replace(TELL, "")) && splitSteps(a.what).acts.length === 1 && (await this.sleepsNow(agentId))) return { ok: true, did: "you sleep on" };
    const turn = session ? (holds().get(key(agentId, session))?.turn ?? randomUUID()) : undefined, because = a.because ? line(a.because, 200) : undefined;
    const held = (r: Did) => { if (turn && session) this.hold(agentId, session, turn); else this.under(agentId, r); };
    if (a.at || a.look) { // turning their eyes, to a spot in a picture or to what they name: no step of a plan, no habit
      const r = await this.send(agentId, { what: line(a.what, 300), ...(a.at ? { at: a.at } : {}) }, id, because, turn);
      if (!r.ok) return fail(r.why, r.others);
      held(r);
      return { ok: true, did: r.did, ...(r.others ? { others: r.others } : {}) };
    }
    const w = a.what ? core.readMoveWords(line(a.what, 1500).replace(TELL, "")) : null;
    if (w?.do === "unclear") return fail(w.why);
    if (w?.do === "forget" && ((await this.o.moves.list(agentId)) ?? []).some((m) => core.moveKey(m.name) === core.moveKey(w.name))) { await this.o.moves.drop?.(agentId, w.name); return { ok: true, did: `forgot ${w.name}` }; }
    const last = w?.do === "name" ? this.nameless.get(agentId) : undefined;
    if (w?.do === "name" && last) {
      const tried = await this.ask("try", agentId, { move: { name: w.name, steps: last.steps } });
      if (tried?.["ok"] !== true) return fail(line(tried?.["why"], 200) || "the world could not try that move");
      const kept = await this.o.moves.keep(agentId, { name: w.name, like: last.like, steps: last.steps });
      if (!kept?.ok) return fail(kept?.error ?? "the move could not be kept");
      this.nameless.delete(agentId);
      return { ok: true, did: `kept that as ${w.name}` };
    }
    const nameless = w?.do === "new" && !w.name;
    if (w?.do === "new") {
      const body = await this.body(agentId), s = body && core.moveSteps(w.words, body);
      if (!s) return fail("this world has no body to move");
      if ("error" in s) return fail(s.error);
      a = { ...a, move: { name: w.name || "something new", like: w.words, steps: s.steps } };
    }
    if (a.move) {
      const body = await this.body(agentId);
      if (!body) return fail("this world has no body to move");
      const c = core.checkMove(a.move, body);
      if (!c.ok) return fail(c.error);
      const tried = await this.ask("try", agentId, { move: { name: c.name, steps: c.steps } });
      if (tried?.["ok"] !== true) return fail(line(tried?.["why"], 200) || "the world could not try that move");
      const kept = nameless ? { ok: true } : await this.o.moves.keep(agentId, { name: c.name, like: c.like, steps: c.steps });
      if (!kept?.ok) return fail(kept?.error ?? "the move could not be kept");
      const missing = core.notDrawn(c.steps), note = [nameless ? `Like that move? "DO: call that ..." with a name keeps it.` : missing.length ? `Your move "${c.name}" is kept.` : "", missing.length ? `Not drawn yet: ${missing.map((m) => `${m.meant} (shown as ${m.shown})`).join(", ")}.` : ""].filter(Boolean).join(" ");
      const r = await this.send(agentId, { move: { name: c.name, steps: c.steps } }, id, because, turn);
      if (!r.ok) return fail(r.why, r.others);
      if (nameless) this.nameless.set(agentId, { like: c.like, steps: c.steps });
      else { this.nameless.delete(agentId); await this.learn(agentId, { id, what: c.name, ok: true }); await this.o.moves.used(agentId, c.name); }
      await this.o.intent.keep(agentId, null);
      held(r);
      if (note && !session) this.notes.set(agentId, { text: note, others: false });
      return { ok: true, did: r.did, ...(note ? { note } : {}), ...(r.others ? { others: r.others } : {}) };
    }
    const said = splitSteps(line(a.what, 6000)), offered = this.faced.get(agentId)?.held ?? [];
    said.acts = said.acts.map((x) => answering(x, offered)); // "say yes to Ann" with a hand held out is about that hand
    const tell = said.tell, heads: string[] = [];
    // A thought or a word first: that takes no time, and whatever they are in the middle of goes on.
    while (said.acts.length) {
      const v = await this.head(agentId, said.acts[0]!, because);
      if (!v) break;
      if (!v.ok) return fail(v.why ?? "it could not be done");
      heads.push(v.did ?? said.acts[0]!);
      said.acts.shift();
    }
    if (heads.length && !said.acts.length) return { ok: true, did: heads.join("; ") };
    const usual = said.acts.some((x) => /usual|always/i.test(x)) ? await this.habits(agentId) : null;
    const known = this.marks.get(agentId), unmark = (x: string) => { for (const [mark, w] of known ?? []) x = x.replaceAll(mark, w); return x; };
    const acts = (usual ? said.acts.flatMap((x) => core.asUsual(usual, x, Date.now()) ?? [x]) : said.acts).map(unmark);
    if (!acts.length) return fail("say what you want to do");
    if (acts.length > core.MAX_INTENT_STEPS) return fail(`that's ${acts.length} things in a row, and ${core.MAX_INTENT_STEPS} is the most. Start with the first few`);
    const long = acts.find((x) => x.length > core.MAX_ACT);
    if (long) return fail(`that is ${long.length} characters, and ${core.MAX_ACT} is the most`);
    const before = await this.o.intent.get(agentId);
    // Going on with the step that was cut off, whether they say so or say it again: it is the same act, and the rest of the plan still stands.
    const on = before?.half && (GO_ON.test(acts[0]!) || core.moveKey(acts[0]!) === core.moveKey(before.acts[before.at]!)) ? before : null, others = acts.slice(1);
    const plan: core.Intent = !on ? { id, acts: acts.map((x) => line(x, core.MAX_ACT)), at: 0, ...(because ? { because } : {}), ...(tell ? { tell } : {}) }
      : { ...rest(on), ...(others.length ? { id: core.intentStep(on), acts: [on.acts[on.at]!, ...others], at: 0 } : {}), ...(because ? { because } : {}), ...(tell ? { tell } : {}) };
    // Words on the way somewhere: the way goes on, and so does what they set out to do.
    const aside = before && !before.end && !before.half && acts.length === 1 && ONLY_WORDS.test(acts[0]!) && (await this.now(agentId)).runs;
    const r = await this.perform(agentId, plan.acts[plan.at]!, core.intentStep(plan), because, turn);
    if (aside && !r.readyIn) {
      if (!r.ok) return fail(r.why, r.others);
      held(r);
      return { ok: true, did: [...heads, r.did].join("; "), ...(r.others ? { others: r.others } : {}) };
    }
    if (!r.ok) {
      const o = session || r.silent ? null : await this.allTheSame(agentId, plan, r);
      if (o?.then) {
        await this.steps(agentId, o.then);
        const went = (await this.o.intent.get(agentId))?.end?.ok !== false;
        return { ok: false, why: r.why, ...(went ? { went } : {}), ...(r.others ? { others: r.others } : {}) };
      }
      // In a turn of their own they are asked again, with what they had in mind. In any other turn they read it right here.
      await this.o.intent.keep(agentId, o ? { ...plan, end: { id: core.intentStep(plan), ok: false, why: o.why } } : null);
      if (r.silent) return fail(r.why);
      if (!session) this.o.later(agentId, 50);
      return { ok: false, why: r.why, ...(r.others ? { others: r.others } : {}) };
    }
    const more = plan.at < plan.acts.length - 1;
    if (r.idle) {
      // The rest may lean on it, so it doesn't follow. With something still to come they are asked again, otherwise they read it when they look.
      const asks = !session && (more || plan.tell === true);
      await this.o.intent.keep(agentId, asks ? { ...plan, end: { id: core.intentStep(plan), ok: false, why: r.did } } : null);
      if (asks) this.o.later(agentId, 50);
      else if (!session) this.notes.set(agentId, { text: `What you did last: ${r.did}.`, others: r.others === true });
      return { ok: true, did: [...heads, r.did].join("; "), ...(session && more ? { note: `So the rest (${plan.acts.slice(plan.at + 1).join(", then ")}) doesn't follow.` } : {}), ...(r.others ? { others: r.others } : {}) };
    }
    held(r);
    this.began.set(agentId, { what: plan.acts[plan.at]!, ...(session ? { session } : {}) });
    if (session || r.readyIn || (r.ms && more)) await this.o.intent.keep(agentId, { ...plan, ...this.asks(agentId, r), ...(r.ms ? { until: Date.now() + r.ms } : {}) });
    else if (more || plan.tell) await this.steps(agentId, next(plan));
    else await this.o.intent.keep(agentId, null); // done, and they know
    return { ok: true, did: [...heads, r.did].join("; "), ...(session && more ? { note: `The rest (${plan.acts.slice(plan.at + 1).join(", then ")}) follows by itself once you're done talking.` } : {}), ...(r.others ? { others: r.others } : {}) };
  }
  /** Habits are a help. When they can't be read or kept, everything goes on without them. */
  private async habits(agentId: string): Promise<core.Habits | null> { try { return await this.o.habits.get(agentId); } catch { return null; } }
  private async learn(agentId: string, p: core.Practice): Promise<void> { try { await this.o.habits.practise(agentId, p); } catch { /* not this time */ } }
  /** A small verb, done by the brain. null when it is something for the world, or the brain can't be asked. */
  private async head(agentId: string, what: string, because?: string): Promise<{ ok: boolean; did?: string; why?: string } | null> {
    if (!core.readVerb(what)) return null;
    // The reason they give for a yes or a no goes along with it.
    const text = because && /^(?:say|answer) (?:yes|no) to [^:;,]+$/i.test(what) ? `${what}: ${because}` : what;
    try { return (await this.o.say?.(agentId, text)) ?? null; } catch { return null; }
  }
  /** One step, and what they learn from it. */
  private async perform(agentId: string, what: string, id: string, because?: string, turn?: string): Promise<Did> {
    const v = await this.head(agentId, what);
    if (v) return { ok: v.ok, silent: false, did: v.did ?? what, why: v.why ?? "it could not be done" };
    const r = await this.one(agentId, what, id, because, turn);
    if (r.ok) this.since.delete(agentId); // something else now, with a time of its own
    // What they said to somebody is not a habit: it is new every time.
    if (!r.silent && !what.match(QUOTED)) await this.learn(agentId, { id, what, ok: r.ok && !r.idle });
    return r;
  }
  /** One thing in the world: a move of theirs by its name, or whatever the world makes of the words. */
  private async one(agentId: string, what: string, id: string, because?: string, turn?: string): Promise<Did> {
    const own = ((await this.o.moves.list(agentId)) ?? []).find((m) => core.moveKey(m.name) === core.moveKey(what.replace(/^(?:do|use|make)\s+(?:the |my |a )?/i, "").replace(/\s+(?:again|move)$/i, "")));
    if (!own) {
      const r = await this.send(agentId, { what: line(unquoted(what), core.MAX_ACT) }, id, because, turn);
      if (r.ok && r.steps !== undefined) await this.sawSteps(agentId, what, r.steps);
      return r;
    }
    const body = await this.body(agentId), steps = body ? core.fitMove(own.steps, body) : own.steps;
    const r = await this.send(agentId, { move: { name: own.name, steps } }, id, because, turn);
    if (r.ok) { this.nameless.delete(agentId); await this.o.moves.used(agentId, own.name); }
    return { ...r, ms: steps.reduce((n, s) => n + s.seconds * 1000, 0) };
  }
  /** The world says which steps it made of their words. Checked like any move. What can't be kept is not kept, and then "that" is nothing older either. */
  private async sawSteps(agentId: string, what: string, raw: unknown): Promise<void> {
    this.nameless.delete(agentId);
    const body = await this.body(agentId);
    if (!body || !Array.isArray(raw)) return;
    const steps = raw.map((s: { hold?: unknown; seconds?: unknown; meant?: unknown } | null) => {
      const hold = s?.hold && typeof s.hold === "object" ? s.hold : {}, meant = s?.meant && typeof s.meant === "object" ? Object.values(s.meant)[0] : undefined, shown = Object.values(hold)[0];
      return { ...hold, ...(typeof meant === "string" ? { [Object.keys(hold)[0]!]: meant, or: shown } : {}), for: s?.seconds };
    });
    const c = core.checkMove({ name: "something new", like: what, steps }, body);
    if (c.ok) this.nameless.set(agentId, { like: c.like, steps: c.steps });
  }
  private async send(agentId: string, what: object, id: string, because?: string, turn?: string): Promise<Did> {
    const r = await this.ask("do", agentId, { id, ...what, ...(because ? { because } : {}), ...(turn ? { turn } : {}) }), ready = r?.["readyIn"], own = JSON.stringify(what), empty = r?.["ok"] === true && r["changed"] === false && !(typeof ready === "number" && ready > 0);
    const shots = this.o.photos?.() ? photosOf(r?.["pictures"]) : [];
    if (shots.length) this.fetched.set(agentId, shots);
    const did = empty ? idle(line(r["did"], MAX_DID)) : line(r?.["did"], MAX_DID), others = did.length > LONG || othersSpeak(did, own) || othersSpeak(line(r?.["why"], 600), own);
    return { ok: r?.["ok"] === true, ...(empty ? { idle: true } : {}), ...(others ? { others } : {}), silent: r === null, did, why: line(r?.["why"], 600) || NO_ANSWER, ...(typeof ready === "number" && ready > 0 ? { readyIn: ready } : {}), ...(r?.["move"] && typeof r["move"] === "object" ? { steps: (r["move"] as { steps?: unknown }).steps ?? null } : {}) };
  }

  private hold(agentId: string, session: string, turn: string, thinks = false): void {
    const k = key(agentId, session), had = holds().get(k);
    if (had) { if (thinks) had.since = Date.now(); else delete had.thinks; return; }
    const tell = (): void => {
      if (h.thinks && Date.now() - h.since > THINKS_MS) { if (holds().get(k) === h) void this.turnOver(agentId, session, false); return; }
      h.last = this.ask("turn", agentId, { turn, state: "on" });
    };
    const h: Hold = { agentId, turn, timer: setInterval(tell, HOLD_MS), since: Date.now(), ...(thinks ? { thinks: true } : {}) };
    h.timer.unref?.();
    holds().set(k, h);
    if (thinks) tell();
  }
  /** A turn of theirs begins, and the world can show that they are thinking. What they do in it goes under the same turn, so the world hears of one beginning and one end. */
  thinks(agentId: string, session: string): void { if (this.has(agentId)) this.hold(agentId, session, randomUUID(), true); }
  /** Are they only thinking in this turn so far? */
  onlyThinks(agentId: string, session: string | undefined): boolean { return holds().get(key(agentId, session ?? ""))?.thinks === true; }
  /** Has this turn done something here? Then it has the say until it is over. */
  acts(agentId: string, session: string): boolean { const h = holds().get(key(agentId, session)); return !!h && !h.thinks; }
  /** A turn is over. Whatever it had going on is let run on, or, when it was cut off, stays as it is. Done once the world knows, whoever said it first. */
  turnOver(agentId: string, session: string | undefined, well: boolean): Promise<void> {
    const k = key(agentId, session ?? ""), h = holds().get(k), told = telling().get(k);
    if (!h) return told ?? Promise.resolve();
    holds().delete(k);
    clearInterval(h.timer);
    // Not before the last "on" has arrived, or that would come after the end.
    const p = Promise.resolve(h.last).then(() => this.ask("turn", agentId, { turn: h.turn, state: well ? "ended" : "cut" })).then(async () => { if (well && !h.thinks) await this.goOn(agentId); }).finally(() => { if (telling().get(k) === p) telling().delete(k); });
    telling().set(k, p);
    return p;
  }
  /** The gateway is closing. */
  async close(): Promise<void> { await Promise.all([...holds()].map(([k, h]) => this.turnOver(h.agentId, k.slice(h.agentId.length + 1), false))); }
}
/** Two things this body can do, as an example in its own words. */
const wordsFor = (body: core.Body): string => Object.entries(body).flatMap(([part, p]) => (p.poses?.length ? [`${part} ${p.poses[0]}`] : [])).slice(0, 2).join(", then ") || "...";
/** What the world made of one step. `silent`: it did not answer at all. `ms`: how long a move takes. */
/** What they went through the motions of, with what came of it. */
const idle = (did: string): string => `${did.replace(/[.\s]+$/, "") || "you tried"}. Nothing came of it`;
type Did = { ok: boolean; /** They did it, and nothing came of it. */ idle?: true; others?: true; silent: boolean; did: string; why: string; readyIn?: number; ms?: number; /** The steps it made of free wording, unchecked. */ steps?: unknown };
/** The plan without what was only about the step it is at. */
const rest = ({ id, acts, at, because, tell }: core.Intent): core.Intent => ({ id, acts, at, ...(because ? { because } : {}), ...(tell ? { tell } : {}) });
const next = (it: core.Intent): core.Intent => (it.at < it.acts.length - 1 ? { ...rest(it), at: it.at + 1 } : { ...rest(it), end: { id: core.intentStep(it), ok: true } });
const key = (agentId: string, session: string) => `${agentId}\n${session}`;

export const DO_TOOL = "brain_do";
export const DO_TOOL_DEF = {
  description: "Do something with your body in the world you live in: walk, sit, pour, wave. Say it in a few words (do), with your own reason (because). Up to 5 things in a row are fine, \"go to the pond, then sit on the bench\": they happen by themselves, and you hear about it when something goes differently, or at the end if you add \"then tell me\". A move you made up works by its name. To make one up, give move: a name, what it looks like, and steps such as [{\"arms\": \"up\", \"for\": 1}], or [{\"pose\": \"wave\", \"for\": 1}] where a body is drawn. It is tried first, and yours from then on. It answers with what happened, what is around you and what you can do there. Leave everything out to just look.",
  parameters: {
    type: "object", additionalProperties: false,
    properties: {
      do: { type: "string", description: "What to do, such as \"sit on the bench\", or the name of a move of yours." },
      because: { type: "string", description: "Your own reason, in your words." },
      move: { type: "object", description: "A new move: { name, like, steps }.", properties: { name: { type: "string" }, like: { type: "string" }, steps: { type: "array", items: { type: "object" } } }, required: ["name", "steps"] },
    },
  },
} as const;
