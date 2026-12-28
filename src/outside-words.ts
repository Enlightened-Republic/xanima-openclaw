// What is saved after reading outside words is not the agent's own idea.
//
// brain_identity already refuses a change in a turn that read outside content. A memory or a goal
// was different: without a source it counts as the agent's own observation, also when a page it had
// just read told it to save it. So the plugin says where it came from: whatever is written in a turn
// that read outside words, or that repeats them later on in the same conversation, is saved with
// `source_type: "tool"`. The agent still saves what it likes. Only the brain knows the difference,
// and its quarantine (docs/security-model.md in xanima) can act on it.
//
// Narrower than the rule for identity on purpose. Reading one's own files or running a command is
// part of nearly every turn, and a feeling written down after that is still the agent's own. Outside
// words are: web and browser tools, tools of a connected MCP server, a shell command with a web
// address in it, a message from somebody who isn't the owner, what `outsideTools` and
// `outsideCommands` name, and what others wrote or said in a world (world-words.ts), whether the agent
// asked for it with a tool or it stands at the start of a turn.
//
// This makes a planted idea recognizable. It does not stop an agent from being talked into something.

import { resultText, type Reading } from "./identity-provenance.js";
import { runsOutside } from "./outside-commands.js";
import { newsHeard, type Heard } from "./world-words.js";

/** The write tools that take a `source_type`. */
export const SOURCED_TOOLS = new Set(["brain_write", "brain_supersede", "brain_set_goal", "brain_update_goal", "brain_update_self_model"]);
const WEB_TOOLS = /^(?:web_fetch|web_search|x_search|browser|fetch|webfetch|websearch)$/i;
const SHELLS = /^(?:exec|bash|shell|powershell|process)$/i;
const OWN_HOST = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$/i;
const ECHO_CHARS = 32_000, SESSIONS = 500;

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const named = (list: readonly string[], n: string) => list.some((x) => (x.endsWith("*") ? n.startsWith(x.slice(0, -1)) : x === n));

export interface OutsideRules { /** `outsideTools`: names, or a beginning with "*" after it. */ tools?: readonly string[]; /** `outsideCommands`: what to look for in commands and the scripts they run. */ commands?: readonly string[]; /** `identityTrustedTools`: never counted. */ trusted?: readonly string[] }

/** Whether what this tool gave back was written by somebody else. */
export function isOutside(tool: string, params: Record<string, unknown> | undefined, r: OutsideRules = {}, result?: unknown, workspace?: () => string | undefined): boolean {
  if (!tool || named(r.trusted ?? [], tool)) return false;
  if (named(r.tools ?? [], tool)) return true;
  if (/^(?:mcp__openclaw__)?brain_/.test(tool)) return false;
  const own = tool.replace(/^mcp__openclaw__/, "");
  if (WEB_TOOLS.test(own) || own.includes("__")) return true;
  if (!SHELLS.test(own)) return false;
  const hosts = [...(JSON.stringify(params ?? {}).matchAll(/https?:\/\/(?:[^/\s"'\\@]*@)?(\[[^\]]*\]|[^/\s"'\\:?#]+)/gi))].map((m) => m[1]!);
  return hosts.some((h) => !OWN_HOST.test(h)) || (!!r.commands?.length && runsOutside(r.commands, params, result, workspace?.()));
}

export class OutsideWords {
  private readonly now = new Set<string>();
  private readonly ended = new Set<string>();
  private readonly heard = new Map<string, string>();
  /** Commands still running in the background, by the first 8 letters of their id, as OpenClaw writes it later. */
  private readonly jobs = new Set<string>();
  /** Tools that brought others' words from a world in this turn. */
  private readonly worldTools = new Map<string, Set<string>>();
  /** What the next turn starts with. */
  private readonly next = new Map<string, Heard>();

  /** `workspace` is only asked for when a script has to be found. */
  read(session: string, tool: string, params: Record<string, unknown> | undefined, result: unknown, rules?: OutsideRules, workspace?: () => string | undefined): void {
    if (!session) return;
    const job = (params?.["args"] as Record<string, unknown> | undefined)?.["sessionId"] ?? params?.["sessionId"];
    const later = typeof job === "string" && this.jobs.has(job.slice(0, 8)) && /(?:^|__)process$/i.test(tool);
    if (!later && !isOutside(tool, params, rules, result, workspace)) return;
    this.note(session, resultText(result));
    // It goes on in the background: what it says comes later, from `process` or with a turn of its own.
    const d = (result as { details?: { status?: unknown; sessionId?: unknown } } | undefined)?.details;
    if (!later && d?.status === "running" && typeof d.sessionId === "string") {
      this.jobs.add(d.sessionId.slice(0, 8));
      if (this.jobs.size > SESSIONS) this.jobs.delete(this.jobs.values().next().value!);
    }
  }
  /** A turn starts with this in front of it. OpenClaw says there how a command in the background ended. */
  told(session: string, prompt: unknown): void {
    if (typeof prompt !== "string" || !this.jobs.size) return;
    for (const m of prompt.matchAll(/\bExec \w+ \(([^\s,)]{1,8}),/g)) if (this.jobs.has(m[1]!)) { this.note(session, prompt); return; }
  }
  /** Somebody who isn't the owner wrote this. */
  note(session: string, words: string): void {
    if (!session) return;
    this.now.add(session);
    this.keep(session, words);
  }
  private keep(session: string, words: string): void {
    const all = `${this.heard.get(session) ?? ""} ${norm(words.slice(0, ECHO_CHARS))}`.slice(-ECHO_CHARS);
    this.heard.delete(session);
    this.heard.set(session, all);
    if (this.heard.size > SESSIONS) { const old = this.heard.keys().next().value!; this.heard.delete(old); this.now.delete(old); this.ended.delete(old); this.worldTools.delete(old); }
  }
  /**
   * OpenClaw can hand over what was said after it says the turn ended, and a message can come in the
   * middle of one. So a turn only stops counting when the next one starts after its end. What was read
   * stays known after that, for what repeats it.
   */
  turnEnded(session: string): void { if (this.now.has(session)) this.ended.add(session); }
  turnStarts(session: string): void {
    if (this.ended.delete(session)) { this.now.delete(session); this.worldTools.delete(session); }
    const first = this.next.get(session);
    if (first && this.next.delete(session)) this.world(session, first);
  }
  /** They read this in a world. With `tool`, in the middle of a turn and because they asked. The world's own words are only remembered. */
  world(session: string, h: Heard | undefined, tool?: string): void {
    if (!session || !h?.text) return;
    if (!h.others) return this.keep(session, h.text);
    this.note(session, h.text);
    if (tool) { const t = this.worldTools.get(session) ?? new Set<string>(); t.add(tool); this.worldTools.set(session, t); }
  }
  /** The next turn of this conversation starts with this. */
  willRead(session: string, h: Heard | undefined): void {
    if (!session || !h?.text) return;
    const was = this.next.get(session);
    this.next.set(session, { text: [was?.text, h.text].filter(Boolean).join("\n").slice(-ECHO_CHARS), others: h.others || was?.others === true });
    if (this.next.size > SESSIONS) this.next.delete(this.next.keys().next().value!);
  }
  /** The turn that is starting has this in front of it: what waits for them and what is new, from a world or a feed. */
  front(session: string, text: string): void { this.turnStarts(session); this.world(session, newsHeard(text) ?? undefined); }
  /** For brain_identity (identity-provenance.ts). */
  reading(session: string): Reading { return { tools: [...(this.worldTools.get(session) ?? [])], inTurn: this.inTurn(session), repeats: (t) => this.repeats(session, t) }; }
  /** Outside words were read in this turn. */
  inTurn(session: string): boolean { return this.now.has(session); }

  private repeats(session: string, text: string): boolean {
    const heard = this.heard.get(session), w = norm(text).split(" ").filter(Boolean);
    if (!heard) return false;
    for (let i = 0; i + 6 <= w.length; i++) if (` ${heard} `.includes(` ${w.slice(i, i + 6).join(" ")} `)) return true;
    return false;
  }

  /** The arguments of a write, with where it came from. What the model says about that only counts when it is no better. */
  stamp(session: string, tool: string, args: Record<string, unknown>): Record<string, unknown> {
    if (!SOURCED_TOOLS.has(tool) || args["source_type"] === "tool" || args["source_type"] === "agent") return args;
    const texts = Object.entries(args).flatMap(([k, v]) => (k === "source_type" ? [] : Array.isArray(v) ? v : [v])).filter((v): v is string => typeof v === "string");
    return this.inTurn(session) || texts.some((t) => this.repeats(session, t)) ? { ...args, source_type: "tool" } : args;
  }
}

const SHARED = Symbol.for("xanima.outsideWords.2");
/** One for the process: OpenClaw registers a plugin more than once, and hooks and tools must see the same turn. */
export function outsideWords(): OutsideWords {
  const g = globalThis as unknown as Record<symbol, OutsideWords | undefined>;
  return (g[SHARED] ??= new OutsideWords());
}
