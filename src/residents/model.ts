// The model that residents think with: any server that speaks OpenAI's chat completions.
//
// It never costs more than was agreed. Every question is counted before it is asked, in a file, so
// a restart doesn't start the day over. When the day's share is used up, or the model can't be
// reached, `ready` is false and nobody is woken: that is nobody's failure, and they go on later.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ResidentsConfig } from "./config.js";

export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export type Message = { role: "system" | "user"; content: string } | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] } | { role: "tool"; tool_call_id: string; content: string };
export interface ToolDef { type: "function"; function: { name: string; description: string; parameters: object } }
interface Spent { day: string; calls: Record<string, number>; strangers: Record<string, number>; neighbors: Record<string, number>; in: number; cached: number; out: number; usd: number }

const TIMEOUT_MS = 60_000, REST_MS = 60_000, REST_MAX_MS = 30 * 60_000;
/** When nobody says what an answer cost: more than one usually does, so the limit holds. */
const UNKNOWN_USD = 0.005;
/** A chat among themselves: so many answers, and then a rest. */
const CHAT = 8, CHAT_MS = 20 * 60_000;
const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** The model could not be asked. The code tells SelfWaker that nobody did anything wrong. */
export class NotNow extends Error { readonly code = "UNAVAILABLE"; readonly retryable = true; }

export class Model {
  private readonly file: string;
  private kept: Spent;
  private fails = 0;
  private restUntil = 0;
  constructor(private readonly o: ResidentsConfig["model"], dataDir: string, private readonly log: { warn: (m: string) => void; info?: (m: string) => void }) {
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, "model-today.json");
    try { this.kept = { ...fresh(), ...(JSON.parse(readFileSync(this.file, "utf8")) as Partial<Spent>) }; } catch { this.kept = fresh(); }
  }

  /** What was asked today. */
  get spent(): Spent { if (this.kept.day !== today()) this.kept = fresh(); return this.kept; }
  private left(who: string): boolean { const { calls, usd } = this.spent; return usd + this.open * UNKNOWN_USD < (this.o.usdPerDay ?? Infinity) && (calls[who] ?? 0) < this.o.perResidentPerDay && Object.values(calls).reduce((a, b) => a + b, 0) < this.o.perDay; }
  /** Can this resident think right now? */
  ready(who: string): boolean { return Date.now() >= this.restUntil && this.left(who); }

  /** Is there anything left for people from outside today? */
  forStrangers(who: string): boolean { return (this.spent.strangers[who] ?? 0) < this.o.strangersPerDay; }

  /** Do they have an answer for somebody else who lives here, or have the two talked enough for now? */
  forNeighbors(who: string, now = Date.now()): boolean { return (this.spent.neighbors[who] ?? 0) < this.o.neighborsPerDay && (this.chats.get(who) ?? []).filter((t) => now - t < CHAT_MS).length < CHAT; }
  /** They answer one of them. */
  neighbor(who: string, now = Date.now()): void {
    this.spent.neighbors[who] = (this.spent.neighbors[who] ?? 0) + 1;
    this.chats.set(who, [...(this.chats.get(who) ?? []).filter((t) => now - t < CHAT_MS), now]);
    this.save();
  }
  /** Asked, and not answered yet. */
  private open = 0;
  private readonly chats = new Map<string, number[]>();

  /** `stranger`: somebody from outside is the reason for this question. */
  async ask(who: string, messages: Message[], tools: ToolDef[] = [], stranger = false): Promise<{ text: string; calls: ToolCall[] }> {
    if (!this.left(who)) throw new NotNow("today's share of the model is used up");
    this.spent.calls[who] = (this.spent.calls[who] ?? 0) + 1;
    if (stranger) this.spent.strangers[who] = (this.spent.strangers[who] ?? 0) + 1;
    this.save();
    const began = Date.now();
    let cost = UNKNOWN_USD;
    this.open++;
    try {
      const key = this.key();
      const r = await fetch(`${this.o.url}/chat/completions`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ max_tokens: this.o.maxTokens, ...this.o.extra, model: this.o.name, messages, ...(tools.length ? { tools } : {}) }),
      });
      if (!r.ok) cost = 0; // turned away
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      const j = (await r.json()) as { choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown; tool_calls?: unknown } }>; usage?: { cost?: unknown; prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } };
      const u = j.usage, p = this.o.usdPerMillion, said = typeof u?.cost === "number" || typeof u?.cost === "string" ? Number(u.cost) : NaN, cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
      cost = said >= 0 ? said : p && u ? (((u.prompt_tokens ?? 0) - cached) * p.in + cached * p.cached + (u.completion_tokens ?? 0) * p.out) / 1e6 : UNKNOWN_USD;
      const m = j.choices?.[0]?.message;
      if (!m) throw new Error("there is no answer in what it sent");
      const s = this.spent;
      s.in += j.usage?.prompt_tokens ?? 0; s.cached += j.usage?.prompt_tokens_details?.cached_tokens ?? 0; s.out += j.usage?.completion_tokens ?? 0;
      this.save();
      this.fails = 0;
      this.log.info?.(`[xanima] ${JSON.stringify({ agentId: who, op: "residents.model", outcome: "ok", ms: Date.now() - began, in: j.usage?.prompt_tokens, cached: j.usage?.prompt_tokens_details?.cached_tokens, out: j.usage?.completion_tokens, ...(j.choices![0]!.finish_reason === "length" ? { cut: true } : {}) })}`);
      const calls = (Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Partial<ToolCall>>) : []).flatMap((c): ToolCall[] => (typeof c?.id === "string" && typeof c.function?.name === "string" ? [{ id: c.id, type: "function", function: { name: c.function.name, arguments: String(c.function.arguments ?? "") } }] : []));
      return { text: typeof m.content === "string" ? m.content.trim() : "", calls };
    } catch (err) {
      // Everyone thinks with the same model, so everyone waits, longer each time.
      const rest = Math.min(REST_MS * 2 ** this.fails++, REST_MAX_MS), why = String(err instanceof Error ? err.message : err).slice(0, 200).replaceAll(this.o.url, "<model>");
      this.restUntil = Date.now() + rest;
      this.log.warn(`[xanima] ${JSON.stringify({ op: "residents.model", outcome: "unreachable", error: why, restSeconds: rest / 1000 })}`);
      throw new NotNow(`the model could not be asked: ${why}`);
    } finally {
      this.open--;
      const max = this.o.usdPerDay ?? Infinity, before = this.spent.usd;
      this.spent.usd = before + cost;
      this.save();
      if (before < max && before + cost >= max) this.log.warn(`[xanima] ${JSON.stringify({ op: "residents.model", outcome: "day_used_up", usd: Number((before + cost).toFixed(4)) })}`);
    }
  }
  private key(): string | undefined {
    if (!this.o.keyFile && !this.o.keyEnv) return undefined;
    let k = "";
    if (this.o.keyFile) try { k = readFileSync(this.o.keyFile, "utf8").trim(); } catch { throw new Error("the file with its key can't be read"); }
    else k = process.env[this.o.keyEnv!]?.trim() ?? "";
    if (!/^[\x21-\x7e]+$/.test(k)) throw new Error("its key is empty or not plain text"); // a file in UTF-16 would go wrong later, and less clearly
    return k;
  }
  private save(): void { writeFileSync(`${this.file}.new`, JSON.stringify(this.kept)); renameSync(`${this.file}.new`, this.file); }
}
const fresh = (): Spent => ({ day: today(), calls: {}, strangers: {}, neighbors: {}, in: 0, cached: 0, out: 0, usd: 0 });
