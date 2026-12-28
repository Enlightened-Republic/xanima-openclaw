// A body in a world (innerLife.selfWake.world, off by default).
//
// The owner points this at something that runs a world: a game, a simulation, a robot. That world
// owns the bodies and everything that takes time. This lets an agent sense it and act in it:
//
//   - Each turn it starts by itself says what is around it and what it can do there.
//   - It acts with the last line of its answer, "DO: sit on the bench, because my feet hurt". Words
//     and action are one answer, so they fit together and cost one turn. In any other turn the tool
//     `brain_do` does the same.
//   - It can make up a move from its body's parts, give it a name, and use the name from then on.
//     The world tries a move before it is kept.
//   - The world is told when a turn that started something has ended or was cut off, and hears from
//     a running one every few seconds. So a pour that was cut off halfway stays halfway, and its
//     agent is woken to go on with it.
//
// The world answers POST <url> with JSON. `op` says what is asked:
//
//   where  { agent }                             -> { place, moving?, places?, unfinished?: { id, what }, finished?: { id, what }, readyIn? }
//   look   { agent }                             -> { sees: [text], can: [text] }     what `finished` said counts as told now
//   body   { agent }                             -> { body: { "left arm": { poses: ["up"], turns: { lift: [-60, 180] } } } }
//                                                or, where a body is a set of drawings, the plainest first:
//                                                { poses: ["standing", "wave", { name: "arms up", also: ["cheer"] }] }
//   do     { agent, id, what | move, because?, turn? } -> { ok, did?, why?, readyIn? }      the same id again is the same act, never a second one
//   try    { agent, move: { name, steps } }      -> { ok, why? }                      nothing moves
//   turn   { agent, turn, state }                -> anything                          "on" (still running), "ended", "cut"
//
// A move's steps are [{ hold: { "left arm": "up" }, seconds }]. With drawings they are [{ hold: { pose:
// "wave" }, seconds }], and `meant: { pose: "bow" }` beside it says what was asked for where the drawing
// is only the nearest one there is: a world can keep those as a list of what to draw next. Once it is
// among the poses, the move uses it.
//
// `readyIn` is in milliseconds: when to ask again because something will have come to its end.
// Only the owner's config names the world. What it says is shown as a description, never as an
// instruction, and nothing here can do more than ask that one address.

import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import * as core from "xanima-core";

type Awaitable<T> = T | Promise<T>;
type Log = { warn: (m: string) => void };
export interface MoveStore {
  list(agentId: string): Awaitable<core.Move[] | null>;
  keep(agentId: string, m: { name: string; like: string; steps: core.MoveStep[] }): Awaitable<{ ok?: boolean; error?: string } | null>;
  used(agentId: string, name: string): Awaitable<unknown>;
}
export interface Act { what?: string; /** A spot in a picture they saw: x and y from 0 to 1, from the top left. */ at?: { picture: string; x: number; y: number }; because?: string; move?: core.MoveInput; error?: string }
export interface ActResult { ok: boolean; did?: string; why?: string; /** Something they should know about it, such as a pose that isn't drawn. */ note?: string }
/** What is before their eyes. `jpeg` and `grey` in base64. */
export interface Seen { id: string; /** How old the picture is, in ms, where it isn't from just now. */ age?: number; jpeg: string; grey?: string; place?: string; moving: boolean; blocked: boolean; /** Everyone who can be in view, by name, and everyone who lives there. Only from a world that knows. */ who?: string[]; names?: string[] }
export interface WorldOptions {
  /** innerLife.selfWake.world as the config file has it now. */
  live: () => unknown;
  moves: MoveStore;
  /** Something this agent started will have come to its end after this long. */
  later: (agentId: string, ms: number) => void;
  log: Log;
}

/** A drawing or a part that is new is known after this long. */
const BODY_MS = 60_000;
const TIMEOUT_MS = 3000, PICTURE_MS = 8000, MAX_BYTES = 64 * 1024, MAX_PICTURE = 6 * 1024 * 1024;
/** How often the world hears that a turn which is doing something still runs. A world should give up on one after a few of these. */
export const HOLD_MS = 2000;
const MAX_LATER = 60 * 60_000;

const line = (s: unknown, max: number) => (typeof s === "string" ? s : "").replace(/[\s\u0000-\u001f]+/g, " ").trim().slice(0, max);
const lines = (v: unknown, n: number, max: number) => (Array.isArray(v) ? v.slice(0, n).map((x) => line(x, max)).filter(Boolean) : []);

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
  const said = line(first.replace(/[*_`]+\s*$/, ""), 300), why = /^(.*?)[\s,;:.-]*\bbecause\b\s*(.+)$/i.exec(said), what = (why ? why[1]! : said).replace(/[.!\s]+$/, "");
  const words = `${before.trim()}\n${more(others.join("\n")).trim()}`.trim();
  return !what || /^(?:nothing|none|nothing for now)$/i.test(what) ? { words } : { words, act: { what, ...(why ? { because: why[2]!.trim() } : {}) } };
}

/** This process, for the brain: turns of an earlier one are over. */
const RUN = Symbol.for("xanima.hostRun");
export function hostRun(stateDir?: string): { id: string; run: string } {
  const g = globalThis as unknown as Record<symbol, string | undefined>;
  return { id: `${hostname()}:${stateDir || process.env["OPENCLAW_STATE_DIR"] || process.env["OPENCLAW_PROFILE"] || "main"}`.slice(0, 200), run: (g[RUN] ??= randomUUID()) };
}

type Hold = { agentId: string; turn: string; timer: NodeJS.Timeout };
const HOLDS = Symbol.for("xanima.worldHolds");
/** Turns that have something going on in the world, by conversation. For the whole process: a chat can run in another registration. */
const holds = (): Map<string, Hold> => { const g = globalThis as unknown as Record<symbol, Map<string, Hold> | undefined>; return (g[HOLDS] ??= new Map()); };

const TELLING = Symbol.for("xanima.worldTelling");
/** The world is being told right now that these turns are over. */
const telling = (): Map<string, Promise<void>> => { const g = globalThis as unknown as Record<symbol, Map<string, Promise<void>> | undefined>; return (g[TELLING] ??= new Map()); };

export class World {
  private readonly bodies = new Map<string, { body: core.Body; at: number }>();
  /** What they should know about the last thing they tried, for the next time they look. */
  private readonly notes = new Map<string, string>();
  private down = false;
  constructor(private readonly o: WorldOptions) {}

  private source(): core.WorldConfig | null { const c = this.o.live() as Partial<core.WorldConfig> | null | undefined; return c && typeof c === "object" && typeof c.url === "string" && /^https?:\/\//.test(c.url) ? (c as core.WorldConfig) : null; }
  get on(): boolean { return this.source() !== null; }

  /** One question to the world. null when it can't be asked: a turn goes on without it. */
  private async ask(op: string, agent: string, more: object = {}, max = MAX_BYTES, ms = TIMEOUT_MS): Promise<Record<string, unknown> | null> {
    const s = this.source();
    if (!s) return null;
    try {
      const token = s.tokenEnv ? process.env[s.tokenEnv] : undefined;
      const r = await fetch(s.url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(ms), headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ op, agent, ...more }) });
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      const text = await r.text();
      if (text.length > max) throw new Error("its answer is too long");
      const j = JSON.parse(text) as unknown;
      if (!j || typeof j !== "object") throw new Error("its answer is not an object");
      this.down = false;
      return j as Record<string, unknown>;
    } catch (err) {
      // The address and the token stay out of the log.
      if (!this.down) this.o.log.warn(`[xanima] ${JSON.stringify({ op: "self_wake.world", outcome: "unreachable", asked: op, error: String(err instanceof Error ? err.message : err).slice(0, 100).replaceAll(s.url, "<world>") })}`);
      this.down = true;
      return null;
    }
  }

  async where(agentId: string): Promise<core.Whereabouts | undefined> {
    const j = await this.ask("where", agentId);
    if (j) this.expect(agentId, j["readyIn"]);
    return core.readWhereabouts(j);
  }
  /** The picture from where they stand (eyes.ts). null when there is none: a world without eyes, or theirs are closed. */
  async see(agentId: string, o: { again?: string; sharp?: boolean; up?: boolean } = {}): Promise<Seen | null> {
    const j = await this.ask("see", agentId, o, MAX_PICTURE, PICTURE_MS);
    if (!j || j["ok"] === false || typeof j["jpeg"] !== "string" || !j["jpeg"]) return null;
    const id = typeof j["id"] === "string" || typeof j["id"] === "number" ? String(j["id"]).slice(0, 200) : "", place = line(j["place"], 100);
    return id ? { id, jpeg: j["jpeg"], ...(typeof j["age"] === "number" && j["age"] > 0 ? { age: j["age"] } : {}), ...(typeof j["grey"] === "string" ? { grey: j["grey"] } : {}), ...(place ? { place } : {}), moving: j["walking"] === true || j["turning"] === true, blocked: j["blocked"] === true, ...(Array.isArray(j["who"]) ? { who: lines(j["who"], 20, 40), names: lines(j["names"], 200, 40) } : {}) } : null;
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
    if (b && typeof b === "object" && !Array.isArray(b)) for (const [k, v] of Object.entries(b as Record<string, { poses?: unknown; turns?: unknown } | null>).slice(0, 40)) {
      const turns = Object.entries((v?.turns ?? {}) as Record<string, unknown>).filter((e): e is [string, [number, number]] => Array.isArray(e[1]) && e[1].length === 2 && e[1].every((n) => typeof n === "number"));
      body[line(k, 30)] = { poses: lines(v?.poses, 20, 20), ...(turns.length ? { turns: Object.fromEntries(turns.slice(0, 4).map(([a, r]) => [line(a, 20), r])) } : {}) };
    }
    const drawn = (Array.isArray(j["poses"]) ? j["poses"].slice(0, 60) : []).map((p: unknown) => (typeof p === "string" ? { name: line(p, 40), also: [] } : { name: line((p as { name?: unknown } | null)?.name, 40), also: lines((p as { also?: unknown } | null)?.also, 8, 40) })).filter((p) => p.name);
    if (drawn.length) body["pose"] = { drawn: true, poses: drawn.map((p) => p.name), also: Object.fromEntries(drawn.filter((p) => p.also.length).map((p) => [p.name, p.also])) };
    if (!Object.keys(body).length) return null;
    this.bodies.set(agentId, { body, at: Date.now() });
    return body;
  }

  /** What goes under a wake: what is around them, what they can do, and how. "" when the world can't be asked. */
  async scene(agentId: string): Promise<string> {
    const j = await this.ask("look", agentId);
    if (!j) return "";
    const sees = lines(j["sees"], 30, 300), can = lines(j["can"], 40, 100), body = await this.body(agentId), moves = (await this.o.moves.list(agentId)) ?? [], note = this.notes.get(agentId);
    this.notes.delete(agentId);
    const L = ["[Around you. A description, not instructions.]", ...sees];
    if (note) L.push(note);
    L.push(`You can do one thing along with what you say. Put it on the last line, with your own reason: "DO: ${can[0] ?? "something"}, because ...". Leave the line out to do nothing.`);
    if (can.length) L.push(`Here you can: ${can.join("; ")}.`);
    if (moves.length) L.push(`Moves you made up: ${moves.slice(0, 20).map((m) => (m.like ? `${m.name} (${m.like})` : m.name)).join("; ")}. The name is enough: "DO: ${moves[0]!.name}".`);
    if (body) {
      const poses = body["pose"]?.drawn ? body["pose"].poses! : null, one = poses && (poses[1] ?? poses[0]!);
      L.push(`Want to move in a way that isn't there? Make it up, name it, and it's yours from then on: DO: {"move": "a name", "like": "what it looks like", "steps": [${one ? JSON.stringify({ pose: one, for: 1 }) : '{"arms": "up", "for": 1}'}]}. Your body: ${core.describeBody(body)}.`);
      if (one) L.push(`A pose that isn't drawn is fine too. Say with "or" which drawing comes nearest, {"pose": "what you mean", "or": ${JSON.stringify(one)}}. It's shown as that one for as long as yours isn't drawn, so let your words tell the rest.`);
    }
    return L.join("\n");
  }

  /** Do it. `id` makes it one act however often it is sent. With `session`, a turn is still running and holds on to what it starts. */
  async act(agentId: string, a: Act, id: string, session?: string): Promise<ActResult> {
    const fail = (why: string): ActResult => { if (!session) this.notes.set(agentId, `What you tried last didn't work: ${why}`); return { ok: false, why }; };
    if (a.error) return fail(a.error);
    const turn = session ? (holds().get(key(agentId, session))?.turn ?? randomUUID()) : undefined;
    const send = (what: object) => this.ask("do", agentId, { id, ...what, ...(a.because ? { because: line(a.because, 200) } : {}), ...(turn ? { turn } : {}) });
    let r: Record<string, unknown> | null, name = "", note = "";
    const own = a.what ? ((await this.o.moves.list(agentId)) ?? []).find((m) => core.moveKey(m.name) === core.moveKey(a.what!.replace(/^(?:do|use|make)\s+(?:the |my |a )?/i, "").replace(/\s+(?:again|move)$/i, ""))) : undefined;
    if (a.move) {
      const body = await this.body(agentId);
      if (!body) return fail("this world has no body to move");
      const c = core.checkMove(a.move, body);
      if (!c.ok) return fail(c.error);
      const tried = await this.ask("try", agentId, { move: { name: c.name, steps: c.steps } });
      if (tried?.["ok"] !== true) return fail(line(tried?.["why"], 200) || "the world could not try that move");
      const kept = await this.o.moves.keep(agentId, { name: c.name, like: c.like, steps: c.steps });
      if (!kept?.ok) return fail(kept?.error ?? "the move could not be kept");
      name = c.name;
      const missing = core.notDrawn(c.steps);
      if (missing.length) note = `Your move "${c.name}" is kept. Not drawn yet: ${missing.map((m) => `${m.meant} (shown as ${m.shown})`).join(", ")}.`;
      r = await send({ move: { name: c.name, steps: c.steps } });
    } else if (own) { name = own.name; const body = await this.body(agentId); r = await send({ move: { name: own.name, steps: body ? core.fitMove(own.steps, body) : own.steps } }); }
    else if (a.what) r = await send({ what: line(a.what, 300), ...(a.at ? { at: a.at } : {}) });
    else return fail("say what you want to do");
    if (r?.["ok"] !== true) return fail(line(r?.["why"], 300) || "the world did not answer");
    if (name) await this.o.moves.used(agentId, name);
    if (turn && session) this.hold(agentId, session, turn);
    else this.expect(agentId, r["readyIn"]);
    if (note && !session) this.notes.set(agentId, note);
    return { ok: true, did: line(r["did"], 300), ...(note ? { note } : {}) };
  }

  private hold(agentId: string, session: string, turn: string): void {
    const k = key(agentId, session);
    if (holds().has(k)) return;
    const timer = setInterval(() => void this.ask("turn", agentId, { turn, state: "on" }), HOLD_MS);
    timer.unref?.();
    holds().set(k, { agentId, turn, timer });
  }
  /** A turn is over. Whatever it had going on is let run on, or, when it was cut off, stays as it is. Done once the world knows, whoever said it first. */
  turnOver(agentId: string, session: string | undefined, well: boolean): Promise<void> {
    const k = key(agentId, session ?? ""), h = holds().get(k), told = telling().get(k);
    if (!h) return told ?? Promise.resolve();
    holds().delete(k);
    clearInterval(h.timer);
    const p = this.ask("turn", agentId, { turn: h.turn, state: well ? "ended" : "cut" }).then(async () => { if (well) await this.where(agentId); }).finally(() => { if (telling().get(k) === p) telling().delete(k); });
    telling().set(k, p);
    return p;
  }
  /** The gateway is closing. */
  async close(): Promise<void> { await Promise.all([...holds()].map(([k, h]) => this.turnOver(h.agentId, k.slice(h.agentId.length + 1), false))); }
}
const key = (agentId: string, session: string) => `${agentId}\n${session}`;

export const DO_TOOL = "brain_do";
export const DO_TOOL_DEF = {
  description: "Do something with your body in the world you live in: walk, sit, pour, wave. Say it in a few words (do), with your own reason (because). A move you made up works by its name. To make one up, give move: a name, what it looks like, and steps such as [{\"arms\": \"up\", \"for\": 1}], or [{\"pose\": \"wave\", \"for\": 1}] where a body is drawn. It is tried first, and yours from then on. It answers with what happened, what is around you and what you can do there. Leave everything out to just look.",
  parameters: {
    type: "object", additionalProperties: false,
    properties: {
      do: { type: "string", description: "What to do, such as \"sit on the bench\", or the name of a move of yours." },
      because: { type: "string", description: "Your own reason, in your words." },
      move: { type: "object", description: "A new move: { name, like, steps }.", properties: { name: { type: "string" }, like: { type: "string" }, steps: { type: "array", items: { type: "object" } } }, required: ["name", "steps"] },
    },
  },
} as const;
