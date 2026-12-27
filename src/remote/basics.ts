// The basics an agent keeps on this side: who it is, its people, what it promised, and what matters most
// of what it remembers.
//
// They are asked for after a turn, when nobody waits, and kept in one small file for each agent. When
// the brain service is down, or answers later than a turn can wait, a turn gets this copy and is told
// how old it is. A service without `brain_wake {action: "basics"}` is asked
// for the parts one by one.
//
// Only shown in conversations nobody but the agent and its owner can hear. The file is readable by
// this user only.

import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as core from "xanima-core";
import { isPrivateSession } from "../left-off.js";

/** Asked for again after a turn, once the copy is this old. */
export const BASICS_FRESH_MS = 5 * 60_000;
const DAY = 24 * 60 * 60_000;
/** What matters most changes slowly, and is more work for the brain to find. */
const MEMORIES_FRESH_MS = 30 * 60_000;
const PEOPLE = 8, PROMISES = 5, MEMORIES = 8;

export interface Basics { at: number; /** As the brain itself puts it, with where they were and what they had on them. */ text?: string; who?: string; people?: string; promises?: string; memories?: string }
type Ask = (agentId: string, tool: string, args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean } | null>;

const fileFor = (agentId: string) => join(core.resolveDataDir(), "basics", `${encodeURIComponent(agentId).replace(/\./g, "%2E").slice(0, 200)}.json`);
const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\s\u0000-\u001f]+/g, " ").trim() : "").slice(0, max).trim();

export function readBasics(agentId: string): Basics | null {
  try {
    const v = JSON.parse(readFileSync(fileFor(agentId), "utf8")) as Basics & { agent?: unknown };
    if (v.agent !== agentId || typeof v.at !== "number") return null;
    return { at: v.at, ...(typeof v.text === "string" ? { text: v.text } : {}), ...(typeof v.who === "string" ? { who: v.who } : {}), ...(typeof v.people === "string" ? { people: v.people } : {}), ...(typeof v.promises === "string" ? { promises: v.promises } : {}), ...(typeof v.memories === "string" ? { memories: v.memories } : {}) };
  } catch { return null; }
}

/** Keeps the newest copy. A brain that knows nothing (any more) leaves nothing behind. */
function keep(agentId: string, b: Basics): void {
  const file = fileFor(agentId);
  if (!b.text && !b.who && !b.people && !b.promises && !b.memories) { rmSync(file, { force: true }); return; }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ agent: agentId, ...b }), { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file); // whole or not at all
}

/**
 * The block for a turn whose memories were not loaded, or "": there is no copy, or others can hear.
 * `known`: who they are reached the turn another way.
 */
export function basicsBlock(agentId: string, sessionKey: string, o: { known?: boolean; now?: number } = {}): string {
  if (!isPrivateSession(sessionKey)) return "";
  const b = readBasics(agentId), now = o.now ?? Date.now();
  if (!b) return "";
  const L = b.text ? b.text.split("\n").filter((x) => !o.known || !x.startsWith("Who you are: ")) : [!o.known && b.who ? `Who you are: ${b.who}` : "", b.people ? `Your people: ${b.people}` : "", b.promises ? `You promised: ${b.promises}` : "", b.memories ? `You remember: ${b.memories}` : ""].filter(Boolean);
  return L.length ? `[BRAIN: the basics, your own copy from ${now - b.at < 60_000 ? "just now" : `${core.durationWords(now - b.at)} ago`}]\n${L.join("\n")}` : "";
}

const parsed = (r: { text: string }): Record<string, unknown> => { const v = JSON.parse(r.text) as unknown; return v && typeof v === "object" ? (v as Record<string, unknown>) : {}; };
const rows = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object") : []);

function peopleOf(status: Record<string, unknown>): string {
  return rows((status["continuity"] as Record<string, unknown> | undefined)?.["bonds"]).slice(0, PEOPLE)
    .map((b) => { const who = line(b["who"], 40), about = line(b["line"], 100); return who && about ? `${who} (${about})` : who; }).filter(Boolean).join("; ");
}
function promisesOf(list: Record<string, unknown>, now: number): string {
  const due = (c: Record<string, unknown>) => (typeof c["due_at"] === "number" ? c["due_at"] : Infinity), day = (t: number) => new Date(t).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
  return rows(list["commitments"]).filter((c) => line(c["title"], 120)).sort((a, b) => due(a) - due(b)).slice(0, PROMISES).map((c) => {
    const to = line(c["counterparty"], 40).replace(/(?<!\p{L})\p{L}/gu, (x) => x.toUpperCase()), t = due(c);
    return `${line(c["title"], 120)}${to && to !== "Self" ? ` (to ${to === "User" ? "your owner" : to})` : ""}${t < Infinity ? `, for ${day(t)}${t < now - DAY ? ", so it's late" : ""}` : ""}`;
  }).join("; ");
}

/** From the agent's own export, which leaves out what is marked sensitive, no longer true or only guessed. "Confirm before
 *  acting" stays out as well: nobody is there to ask. */
function memoriesOf(pkg: Record<string, unknown>): string {
  const content = (pkg["content"] ?? {}) as Record<string, unknown>, num = (v: unknown) => (typeof v === "number" ? v : 0.5);
  const weight = (m: Record<string, unknown>) => num(m["importance"]) * num((m["provenance"] as Record<string, unknown> | undefined)?.["confidence"]);
  const say = (m: Record<string, unknown>) => { const all = line(m["content"], 1000) || line(m["label"], 200); return (all.length > 160 ? `${all.slice(0, 159).replace(/\s+\S*$/, "")}…` : all).replace(/[.;]+$/, ""); };
  return [...new Set(rows(content["facts"]).filter((m) => (m["sensitivity"] ?? "normal") === "normal" && !core.looksLikeInjection(`${String(m["label"])} ${String(m["content"])}`)).sort((a, b) => weight(b) - weight(a)).map(say).filter(Boolean))].slice(0, MEMORIES).join("; ");
}

/** Asks for a new copy after turns, one at a time for each agent. `ask` gives null when the brain didn't answer. */
export class BasicsKeeper {
  private readonly asked = new Map<string, number>();
  private readonly running = new Map<string, Promise<void>>();
  private readonly dropped = new Set<string>();
  private readonly remembered = new Map<string, { at: number; text: string }>();
  constructor(private readonly o: { ask: Ask; failed: (agentId: string, error: string) => void; /** False where turns get no memories at all (injectionCategories.recall). */ memories?: () => boolean; now?: () => number }) {}

  refresh(agentId: string): Promise<void> {
    const now = (this.o.now ?? Date.now)(), busy = this.running.get(agentId);
    if (busy) return busy;
    if (now - (this.asked.get(agentId) ?? -Infinity) < BASICS_FRESH_MS) return Promise.resolve();
    const p = this.fetch(agentId, now).catch((err) => { this.o.failed(agentId, String(err)); }).finally(() => { this.running.delete(agentId); });
    this.running.set(agentId, p);
    return p;
  }
  private async fetch(agentId: string, now: number): Promise<void> {
    this.dropped.delete(agentId);
    const old = readBasics(agentId), b: Basics = { at: now };
    // A service from xanima 0.9 has it ready, with where they are and what is in their pocket.
    const ready = await this.o.ask(agentId, "brain_wake", { action: "basics" });
    if (!ready) return;
    if (!ready.isError) { const v = parsed(ready)["text"]; if (typeof v === "string") b.text = v.slice(0, 4000); }
    // One after the other: this is never in a hurry, and the brain may be the slow one.
    if (b.text === undefined) for (const [part, tool, args, read] of [
      ["who", "brain_identity", { action: "get", format: "json" }, (v) => line(v["identity"], 1200)],
      ["people", "brain_inner", { action: "status", format: "json" }, peopleOf],
      ["promises", "brain_commitments", { status: "open", format: "json" }, (v) => promisesOf(v, now)],
    ] as Array<[("who" | "people" | "promises"), string, Record<string, unknown>, (v: Record<string, unknown>) => string]>) {
      const r = await this.o.ask(agentId, tool, args);
      if (!r) return; // it didn't answer: the whole old copy stays, and the next turn asks again
      // A tool that is off there (no inner life) or older says no. What is known from before is as good as it gets.
      const text = r.isError ? old?.[part] : read(parsed(r));
      if (text) b[part] = text;
    }
    const off = this.o.memories?.() === false;
    if (off && b.text) b.text = b.text.split("\n").filter((x) => !x.startsWith("You remember: ")).join("\n");
    let m = off || b.text !== undefined ? { at: now, text: "" } : this.remembered.get(agentId); // its own text has them already
    if (!m || now - m.at >= MEMORIES_FRESH_MS) {
      const r = await this.o.ask(agentId, "brain_export_soul", { profile: "compact", format: "json" });
      if (!r) return;
      m = { at: now, text: r.isError ? old?.memories ?? "" : memoriesOf(parsed(r)) };
    }
    if (m.text) b.memories = m.text;
    if (this.dropped.delete(agentId)) return;
    if (b.text === undefined) this.remembered.set(agentId, m);
    keep(agentId, b);
    this.asked.set(agentId, now);
  }
  /** The brain was emptied: so is this. */
  forget(agentId: string): void { if (this.running.has(agentId)) this.dropped.add(agentId); this.asked.delete(agentId); this.remembered.delete(agentId); keep(agentId, { at: 0 }); }
  settle(): Promise<unknown> { return Promise.all(this.running.values()); }
}
