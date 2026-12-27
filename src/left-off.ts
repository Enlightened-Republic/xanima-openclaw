// Where they left off (innerLife.leftOff, on with selfWake): keeps the end of every turn and gives
// it back when the next one starts, in whatever session that is (xanima-core's inner-leftoff).
//
// A heartbeat, a chat and a self-started turn are separate sessions in OpenClaw, and heartbeat
// replies are left out of memory as noise. Without this, what an agent was in the middle of is
// gone unless it wrote it down.

import * as core from "xanima-core";
import { isHeartbeatSessionKey } from "./system-noise.js";
import { remembered } from "./said-do.js";
import { CONSOLIDATION_CRON_ID } from "./engram-graft.js";

/**
 * Conversations nobody but the agent and its owner can hear: its main one, its heartbeat, and the
 * one it wakes itself in. Every other key, known or not, is treated as shared.
 */
export const isPrivateSession = (sessionKey: string): boolean => /^agent:[^:]+:(?:(?:main|xanima-self)(?::heartbeat)?|heartbeat)$/.test(sessionKey);

type Ctx = { sessionKey?: string; trigger?: string } | undefined;
type Log = { debug?: (m: string) => void };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Hooks = { on: (hook: string, handler: (event: any, ctx: any) => unknown, opts?: { priority?: number; timeoutMs?: number }) => void };
export interface LeftOffStore {
  save(agentId: string, i: core.LeftOffInput): Promise<unknown> | unknown;
  read(agentId: string, r: core.LeftOffRead): Promise<string> | string;
}

export function registerLeftOff(api: Hooks, o: { isOn: (agentId: string) => boolean; agents: () => string[]; resolveAgentId: (ctx: unknown) => string; store: LeftOffStore; log: Log }): void {
  /** What the running turn of each session has done so far: OpenClaw may say it ended before it hands over the words. */
  const spoke = new Set<string>(), endedWell = new Set<string>(), saving = new Map<string, Promise<unknown>>();
  const who = (ctx: Ctx) => { const a = o.resolveAgentId(ctx); return ctx?.sessionKey && o.agents().includes(a) && o.isOn(a) ? a : null; };
  const safely = async <T>(f: () => Promise<T> | T, or: T): Promise<T> => { try { return await f(); } catch (err) { o.log.debug?.(`[xanima] ${JSON.stringify({ op: "left_off", outcome: "error", error: String(err) })}`); return or; } };
  // One after the other for each session, so "done" never overtakes the words it is about.
  const save = (a: string, i: core.LeftOffInput) => {
    const k = `${a}\n${i.session}`, p = (saving.get(k) ?? Promise.resolve()).then(() => safely<unknown>(() => o.store.save(a, i), null)).finally(() => { if (saving.get(k) === p) saving.delete(k); });
    saving.set(k, p);
    return p;
  };
  const read = (a: string, session: string, fresh: boolean) => safely(() => o.store.read(a, { session: session.slice(0, 200), fresh, private: isPrivateSession(session) }), "");

  api.on("before_prompt_build", (async (e: { kind?: string; messages?: Array<{ role?: string }> } | undefined, ctx: Ctx) => {
    const a = who(ctx), s = ctx?.sessionKey ?? "";
    if (!a || s.startsWith("voice:")) return;
    spoke.delete(s); endedWell.delete(s);
    if (e?.kind === "heartbeat" || isHeartbeatSessionKey(s)) return; // its own hook, below
    const text = await read(a, s, !e?.messages?.some((m) => m?.role === "assistant"));
    return text ? { prependContext: text } : undefined;
  }), { priority: 0, timeoutMs: 2000 });

  // OpenClaw before 2026.12. Each heartbeat starts with nothing in view.
  api.on("heartbeat_prompt_contribution", (async (_e: unknown, ctx: Ctx) => {
    const a = who(ctx);
    if (a) { spoke.delete(ctx!.sessionKey!); endedWell.delete(ctx!.sessionKey!); }
    const text = a ? await read(a, ctx!.sessionKey!, true) : "";
    return text ? { appendContext: text } : undefined;
  }), { priority: 0, timeoutMs: 2000 });

  api.on("llm_output", ((e: { assistantTexts?: string[]; content?: string; prompt?: string } | undefined, ctx: Ctx) => {
    const a = who(ctx), s = ctx?.sessionKey ?? "";
    // Host upkeep is not something they did.
    if (!a || ctx?.trigger === "memory" || (e?.prompt ?? "").includes(`[${CONSOLIDATION_CRON_ID.replace("openwave", "xanima")}]`)) return;
    const text = remembered(a, (e?.assistantTexts ?? (e?.content ? [e.content] : [])).join("\n").trim());
    if (!text || core.isSilentReplyText(text) || !core.ownWords(text)) return;
    const done = endedWell.delete(s);
    if (!done) spoke.add(s);
    return save(a, { session: s.slice(0, 200), text: core.ownWords(text).slice(-4000), ...(done ? { done } : {}) });
  }));

  api.on("agent_end", ((e: { success?: boolean } | undefined, ctx: Ctx) => {
    const a = who(ctx), s = ctx?.sessionKey ?? "";
    // A turn that did not end well stays "cut off".
    if (!a) return;
    const said = spoke.delete(s);
    if (e?.success === false) return;
    if (!said) { endedWell.add(s); return; }
    return save(a, { session: s.slice(0, 200), done: true });
  }));
}
