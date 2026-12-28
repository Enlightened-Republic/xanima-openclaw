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
interface Spent { day: string; calls: Record<string, number>; in: number; cached: number; out: number }

const TIMEOUT_MS = 60_000, REST_MS = 60_000, REST_MAX_MS = 30 * 60_000;
const today = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** The model could not be asked. The code tells SelfWaker that nobody did anything wrong. */
export class NotNow extends Error { readonly code = "UNAVAILABLE"; readonly retryable = true; }

export class Model {
  private readonly file: string;
  private kept: Spent;
  private fails = 0;
  private restUntil = 0;
  constructor(private readonly o: ResidentsConfig["model"], dataDir: string, private readonly log: { warn: (m: string) => void }) {
    mkdirSync(dataDir, { recursive: true });
    this.file = join(dataDir, "model-today.json");
    try { this.kept = { ...fresh(), ...(JSON.parse(readFileSync(this.file, "utf8")) as Partial<Spent>) }; } catch { this.kept = fresh(); }
  }

  /** What was asked today. */
  get spent(): Spent { if (this.kept.day !== today()) this.kept = fresh(); return this.kept; }
  private left(who: string): boolean { const { calls } = this.spent; return (calls[who] ?? 0) < this.o.perResidentPerDay && Object.values(calls).reduce((a, b) => a + b, 0) < this.o.perDay; }
  /** Can this resident think right now? */
  ready(who: string): boolean { return Date.now() >= this.restUntil && this.left(who); }

  async ask(who: string, messages: Message[], tools: ToolDef[] = []): Promise<{ text: string; calls: ToolCall[] }> {
    if (!this.left(who)) throw new NotNow("today's share of the model is used up");
    this.spent.calls[who] = (this.spent.calls[who] ?? 0) + 1;
    this.save();
    const key = this.o.keyEnv ? process.env[this.o.keyEnv] : undefined;
    try {
      if (this.o.keyEnv && !key) throw new Error(`the variable ${this.o.keyEnv} is empty`);
      const r = await fetch(`${this.o.url}/chat/completions`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify({ max_tokens: this.o.maxTokens, ...this.o.extra, model: this.o.name, messages, ...(tools.length ? { tools } : {}) }),
      });
      if (!r.ok) throw new Error(`it answered ${r.status}`);
      const j = (await r.json()) as { choices?: Array<{ message?: { content?: unknown; tool_calls?: unknown } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } };
      const m = j.choices?.[0]?.message;
      if (!m) throw new Error("there is no answer in what it sent");
      const s = this.spent;
      s.in += j.usage?.prompt_tokens ?? 0; s.cached += j.usage?.prompt_tokens_details?.cached_tokens ?? 0; s.out += j.usage?.completion_tokens ?? 0;
      this.save();
      this.fails = 0;
      const calls = (Array.isArray(m.tool_calls) ? (m.tool_calls as Array<Partial<ToolCall>>) : []).flatMap((c): ToolCall[] => (typeof c?.id === "string" && typeof c.function?.name === "string" ? [{ id: c.id, type: "function", function: { name: c.function.name, arguments: String(c.function.arguments ?? "") } }] : []));
      return { text: typeof m.content === "string" ? m.content.trim() : "", calls };
    } catch (err) {
      // Everyone thinks with the same model, so everyone waits, longer each time.
      const rest = Math.min(REST_MS * 2 ** this.fails++, REST_MAX_MS), why = String(err instanceof Error ? err.message : err).slice(0, 200).replaceAll(this.o.url, "<model>");
      this.restUntil = Date.now() + rest;
      this.log.warn(`[xanima] ${JSON.stringify({ op: "residents.model", outcome: "unreachable", error: why, restSeconds: rest / 1000 })}`);
      throw new NotNow(`the model could not be asked: ${why}`);
    }
  }
  private save(): void { writeFileSync(`${this.file}.new`, JSON.stringify(this.kept)); renameSync(`${this.file}.new`, this.file); }
}
const fresh = (): Spent => ({ day: today(), calls: {}, in: 0, cached: 0, out: 0 });
