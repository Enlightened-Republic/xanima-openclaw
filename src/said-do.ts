// "DO: ..." in any turn. In a turn they start themselves the pulse reads that line (self-wake.ts).
// This is the same line when somebody talks to them, in a group chat or on a heartbeat.
//
//   - Nobody reads the line: it is taken out of every reply before it is sent, out of what the
//     agent sends with a tool, and out of the conversation that is kept. OpenClaw shows no live
//     preview in a chat app while a plugin can still change the reply, so it is not seen there either.
//     Its own web chat is the exception: that one shows words as they are typed, and no plugin
//     can change those. So there they are asked to leave the line out and use `brain_do` as before. A
//     line they write anyway is done, and is gone when the conversation is opened again.
//   - Only their own line counts: what is quoted, in a code block, or was in anything they read in
//     this conversation is never done.
//   - Once for each turn, when the turn has ended well.
//   - They read next time, in the same conversation, what came of it.

import { outsideWords } from "./outside-words.js";
import { SELF_WAKE_SESSION } from "./system-noise.js";
import { splitAct, type Act, type ActResult } from "./world.js";

const START = /^ {0,3}(?:\*\*|__|`)?DO:/;
/** At the end of a sentence it counts too: "On my way. DO: go to the pond". */
const INLINE = /(?:[.!?…)]|\p{Extended_Pictographic}\uFE0F?)\s+(?=(?:\*\*|__|`)?DO:)/u;
const MAX_MOVE_LINES = 60;
/** "DO: drink water / DON'T: skip lunch" is advice. */
const ADVICE = /^\s*(?:[-*]\s*)?(?:\*\*|__)?(?:DON['’]?T|DO NOT):/m;

/** The words for others, and the lines that were for the world, as they were written. */
export function takeOut(text: string): { words: string; acts: string[] } {
  if (!text.includes("DO:") || ADVICE.test(text)) return { words: text, acts: [] };
  const keep: string[] = [], acts: string[] = [], all = text.split("\n");
  let fence = "";
  for (let i = 0; i < all.length; i++) {
    const l = all[i]!, f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence) { if (f?.startsWith(fence)) fence = ""; keep.push(l); continue; }
    if (f) { fence = f; keep.push(l); continue; }
    if (/^\s*>/.test(l)) { keep.push(l); continue; }
    let own = l;
    if (!START.test(l)) {
      const m = INLINE.exec(l), at = m ? m.index + m[0].length : -1;
      // Inside quotes it is somebody's words.
      if (at < 0 || (l.slice(0, at).match(/["“”]/g)?.length ?? 0) % 2) { keep.push(l); continue; }
      keep.push(l.slice(0, at).trimEnd());
      own = l.slice(at);
    }
    // A new move can be written as an object over more than one line.
    if (/DO:[*_`\s]*\{/.test(own)) for (let n = i, o = own; n < all.length && n < i + MAX_MOVE_LINES; o += `\n${all[++n] ?? ""}`) if (whole(o)) { own = o; i = n; break; }
    acts.push(own);
  }
  return acts.length ? { words: keep.join("\n").replace(/\n{3,}/g, "\n\n").trim(), acts } : { words: text, acts };
}
const whole = (s: string): boolean => { try { JSON.parse(s.slice(s.indexOf("{"), s.lastIndexOf("}") + 1)); return true; } catch { return false; } };

/** Who has a body right now. Nobody, as long as there is no world. */
let hasBody: (agentId: string) => boolean = () => false;
/** What they said, for their own memory: the same, without a line that could be taken for one to do. */
export function remembered(agentId: string, text: string): string {
  if (!text.includes("DO:") || !hasBody(agentId)) return text;
  const { words, acts } = takeOut(text);
  return acts.length ? `${words}\n(And then, in the world: ${acts.map((a) => a.replace(/^[\s*_`]*DO:[*_`\s]*/, "")).join("; ")})`.trim() : text;
}

const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Everything that came after a "DO:" in what they read. */
export const doneByOthers = (heard: string): string[] => [...heard.matchAll(/\bdo:[ \t*_`]*(.+)/gi)].map((m) => plain(m[1]!)).filter(Boolean);
/** Is this line one they read, rather than one of their own? */
export function isTheirs(act: Act, heard: string[]): boolean {
  const mine = plain(act.what ?? (act.move ? JSON.stringify(act.move) : ""));
  return !!mine && heard.some((h) => h === mine || (Math.min(h.length, mine.length) >= 8 && (h.startsWith(mine) || mine.startsWith(h))));
}

/** OpenClaw says this when no answer came out. It did: they did something, and had nothing to say. */
const MISSING = /^No answer was returned\.|^(?:⚠️\s*)?OpenClaw couldn't produce or deliver a reply\./;
/** What is left says nothing to anyone: OpenClaw's own words for "no answer". */
const SILENT = /^(?:NO_REPLY|HEARTBEAT_OK)?[.\s*_`]*$/;

type Turn = { heard: string[]; act?: Act; said: boolean; ended?: boolean; over: boolean };
type State = {
  /** Running turns, by run. */ turns: Map<string, Turn>;
  /** What came of the last line, by agent and conversation. */ news: Map<string, string>;
  /** Replies sent in pieces: the line was at the end of the last piece, so the next one can begin with the rest of it. */ cut: Set<string>;
  /** Turns in which they only did something. */ quiet: Set<string>;
};
const STATE = Symbol.for("xanima.saidDo");
/** For the whole process: a chat can run in another registration. */
const state = (): State => { const g = globalThis as unknown as Record<symbol, State | undefined>; return (g[STATE] ??= { turns: new Map(), news: new Map(), cut: new Set(), quiet: new Set() }); };
const MAX_KEPT = 500;
const trim = (m: { size: number; keys(): Iterator<string>; delete(k: string): unknown }) => { while (m.size > MAX_KEPT) m.delete(m.keys().next().value!); };

type Ctx = { agentId?: string; sessionKey?: string; runId?: string; trigger?: string; messageProvider?: string } | undefined;
type Part = { type?: string; text?: string };
type Message = { role?: string; content?: string | Part[] };
type Payload = { text?: string; mediaUrl?: string; mediaUrls?: string[] } & Record<string, unknown>;
type Hooks = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on: (hook: string, handler: (event: any, ctx: any) => unknown, opts?: { priority?: number; timeoutMs?: number }) => void;
};
const textOf = (m: Message | undefined): string => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("\n") : "");
const read = (ms: unknown): string[] => (Array.isArray(ms) ? (ms as Message[]).filter((m) => m?.role !== "assistant").flatMap((m) => doneByOthers(textOf(m))) : []);

export const HINT = 'You have a body in the world while you talk, too. To do something there, end your answer with a line of its own: "DO: ...", in plain words, with your own reason after "because" if you have one. It happens when your answer is finished. Nobody reads that line, so say in your words what others should notice. Leave it out to do nothing.';

/** Said in the turn itself: OpenClaw can keep the text above for a whole conversation, and one conversation can go from a chat app to the web chat. */
export const WEB = "[This is the web chat. The \"DO:\" line could be read here while you write, so leave it out and use brain_do.]";

export function registerSaidDo(api: Hooks, o: {
  /** Does this agent have a body, right now? */
  isOn: (agentId: string) => boolean;
  resolveAgentId: (ctx: unknown) => string;
  act: (agentId: string, sessionKey: string, act: Act, id: string) => Promise<ActResult>;
  log: { info: (m: string) => void; warn: (m: string) => void };
}): void {
  const s = state();
  hasBody = o.isOn;
  /** The agent whose own turn this is. A turn they started themselves has its own reader, and a helper has no body. */
  const who = (ctx: Ctx): string | null => {
    const k = ctx?.sessionKey ?? "";
    if (!k || ctx?.trigger === "memory" || /:subagent:/.test(k) || new RegExp(`:(?:${SELF_WAKE_SESSION}|xanima-)`).test(k)) return null;
    const a = o.resolveAgentId(ctx);
    return o.isOn(a) ? a : null;
  };
  /** Whose words are going out. Without a conversation nobody can tell, and then the line goes too. */
  const speaks = (ctx: Ctx): boolean => !(ctx?.agentId || ctx?.sessionKey) || o.isOn(o.resolveAgentId(ctx));
  const turn = (id: string): Turn => { let t = s.turns.get(id); if (!t) { s.turns.set(id, (t = { heard: [], said: false, over: false })); trim(s.turns); } return t; };
  const runOf = (e: { runId?: string } | undefined, ctx: Ctx): string => e?.runId ?? ctx?.runId ?? "";

  api.on("before_prompt_build", (e: { prompt?: string; messages?: unknown[] } | undefined, ctx: Ctx) => {
    const a = who(ctx);
    if (!a) return;
    const id = runOf(undefined, ctx);
    if (id) turn(id).heard.push(...doneByOthers(e?.prompt ?? ""), ...read(e?.messages));
    const k = `${a}\n${ctx!.sessionKey}`, news = s.news.get(k);
    s.news.delete(k);
    const more = [news, ctx!.messageProvider === "webchat" ? WEB : ""].filter(Boolean).join("\n\n");
    return { appendSystemContext: HINT, ...(more ? { prependContext: more } : {}) };
  });

  // OpenClaw may say that a turn has ended before it hands over the words.
  const go = async (a: string, session: string, id: string, t: Turn): Promise<void> => {
    if (!t.said || t.ended === undefined || t.over) return;
    t.over = true;
    const act = t.act;
    if (!act || !t.ended) return;
    const tell = (text: string) => { s.news.set(`${a}\n${session}`, `[${text}]`); trim(s.news); };
    const what = act.what ?? "your new move";
    if (isTheirs(act, t.heard)) {
      o.log.info(`[xanima] ${JSON.stringify({ agentId: a, op: "said_do", outcome: "not_theirs" })}`);
      return tell(`"${what}" was not done: that line was in something you read here. If you want it yourself, say it in your own words.`);
    }
    try {
      const r = await o.act(a, session, act, `said:${id}`);
      o.log.info(`[xanima] ${JSON.stringify({ agentId: a, op: "said_do", outcome: r.ok ? "ok" : "refused", ...(r.ok ? {} : { why: r.why }) })}`);
      const heard = [r.did, r.why, r.note].filter(Boolean).join("\n");
      outsideWords().willRead(session, { text: heard, others: r.others === true });
      tell(r.ok ? `After your last answer here you did this: ${r.did || what}.${r.note ? ` ${r.note}` : ""}` : `After your last answer here you tried "${what}". That didn't work: ${r.why}`);
    } catch (err) {
      o.log.warn(`[xanima] ${JSON.stringify({ agentId: a, op: "said_do", outcome: "error", error: String(err) })}`);
    }
  };
  api.on("llm_output", (e: { runId?: string; prompt?: string; assistantTexts?: string[]; content?: string } | undefined, ctx: Ctx) => {
    const a = who(ctx), id = runOf(e, ctx);
    if (!a || !id) return;
    const t = turn(id), own = (e?.assistantTexts ?? (e?.content ? [e.content] : [])).flatMap((x) => takeOut(x).acts.slice(0, 1)).at(-1);
    t.heard.push(...doneByOthers(e?.prompt ?? "")); // with what came to mind: that can be something another one wrote yesterday
    t.said = true;
    t.act = own === undefined ? undefined : splitAct(own.trimStart()).act;
    return go(a, ctx!.sessionKey!, id, t);
  });
  api.on("agent_end", (e: { runId?: string; success?: boolean; messages?: unknown[] } | undefined, ctx: Ctx) => {
    const a = who(ctx), id = runOf(e, ctx);
    if (!a || !id) return;
    const t = turn(id);
    t.heard.push(...read(e?.messages)); // what they looked up in this turn is not their own either
    t.ended = e?.success !== false;
    return go(a, ctx!.sessionKey!, id, t);
  });

  // ─── what others read ──────────────────────────────────────────────────────
  api.on("reply_payload_sending", (e: { payload?: Payload; kind?: string; runId?: string; sessionKey?: string } | undefined, ctx: Ctx) => {
    const p = e?.payload;
    if (typeof p?.text !== "string" || !speaks({ ...ctx, sessionKey: ctx?.sessionKey ?? e?.sessionKey })) return;
    const id = runOf(e, ctx);
    if (id && MISSING.test(p.text) && s.quiet.delete(id)) return { cancel: true, reason: "only something to do" };
    const piece = e?.kind === "block" && !!id, rest = piece && s.cut.delete(id);
    // The line is the last thing they write, so what follows it in the next piece is still that line.
    const text = rest ? p.text.replace(/^[^\n]*\n?/, "") : p.text, { words, acts } = takeOut(text);
    if (piece && ((acts.length && text.trimEnd().endsWith(acts.at(-1)!.trimEnd())) || (rest && !text))) { s.cut.add(id); trim(s.cut); }
    if (!acts.length && !rest) return;
    const more = p.mediaUrl || p.mediaUrls?.length;
    if (id && SILENT.test(words) && !more && !piece) { s.quiet.add(id); trim(s.quiet); }
    return SILENT.test(words) && !more ? { cancel: true, reason: "only something to do" } : { payload: { ...p, text: SILENT.test(words) ? "" : words } };
  }, { priority: -100 });
  // Also what they send with a tool. Here too, because OpenClaw keeps a copy of what was asked for.
  api.on("before_tool_call", (e: { toolName?: string; params?: Record<string, unknown> } | undefined, ctx: Ctx) => {
    if (!/^(?:message|sessions_send)$/.test(e?.toolName ?? "") || !speaks(ctx)) return;
    const params = { ...e!.params };
    let found = false;
    for (const k of ["message", "text", "content", "caption"]) if (typeof params[k] === "string") {
      const { words, acts } = takeOut(params[k]);
      if (acts.length && !SILENT.test(words)) { params[k] = words; found = true; }
    }
    return found ? { params } : undefined;
  }, { priority: -100 });
  api.on("message_sending", (e: { content?: string } | undefined, ctx: Ctx) => {
    if (typeof e?.content !== "string" || !speaks(ctx)) return;
    const { words, acts } = takeOut(e.content);
    return !acts.length ? undefined : SILENT.test(words) ? { cancel: true, cancelReason: "only something to do" } : { content: words };
  }, { priority: -100 });
  // The conversation that is kept: people read it back, and it is sent to the model again.
  api.on("before_message_write", (e: { message?: Message; agentId?: string; sessionKey?: string } | undefined, ctx: Ctx) => {
    const m = e?.message;
    if (m?.role !== "assistant" || !who({ ...ctx, agentId: ctx?.agentId ?? e?.agentId, sessionKey: ctx?.sessionKey ?? e?.sessionKey })) return;
    let found = false;
    const clean = (x: string): string => { const { words, acts } = takeOut(x); if (!acts.length) return x; found = true; return SILENT.test(words) ? "NO_REPLY" : words; };
    const content = typeof m.content === "string" ? clean(m.content) : m.content?.map((p) => (p?.type === "text" && typeof p.text === "string" ? { ...p, text: clean(p.text) } : p));
    return found ? { message: { ...m, content } } : undefined;
  });
}
