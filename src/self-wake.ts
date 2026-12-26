// Self-waking (innerLife.selfWake, off by default): the host side of xanima-core's inner-wake.
//
// Every minute the pulse asks one brain after another whether a want is strong enough to
// act on (arithmetic, no model call). When one is, it starts a normal turn for that agent
// with OpenClaw's api.runtime.subagent.run and reports back how it went.
//
//   - Not a heartbeat: OpenClaw 2026.12 retires that system, and Xanima drops heartbeat
//     turns as noise. These turns carry no heartbeat marker, so the reply is kept.
//   - Its own conversation, `agent:<id>:xanima-self`, never delivered to a chat. Verified on
//     2026.11.3 and 2026.12.21: the agent's normal tools are there, message_received does
//     not fire, and hooks see trigger "user".
//   - Never the owner speaking: identity-provenance.ts reads this session as reflection.
//   - At most one agent is woken per pulse, so a full house does not start at once.
//
// The brain decides (rest, quiet, daily cap, breaker), so local mode and the brain service
// behave the same: only the WakeStore differs.

import * as core from "xanima-core";
import { SELF_WAKE_SESSION, isHeartbeatSessionKey } from "./system-noise.js";

export const selfWakeSessionKey = (agentId: string): string => `agent:${agentId}:${SELF_WAKE_SESSION}`;

type Awaitable<T> = T | Promise<T>;
/** Where the wake decisions live: this process's brains, or the brain service. null = could not be asked. */
export interface WakeStore {
  claim(agentId: string): Awaitable<core.WakeClaim | null>;
  finish(agentId: string, wakeId: string, r: core.FinishInput): Awaitable<{ outcome?: string; paused?: boolean; pausedReason?: string } | null>;
  signal(agentId: string, event: string): Awaitable<unknown>;
  stop(agentId: string, reason: string): Awaitable<unknown>;
  start(agentId: string): Awaitable<unknown>;
  status(agentId: string): Awaitable<core.WakeStatus | null>;
}

type RunResult = { status?: string; error?: string; terminalReply?: { text?: string }; payloads?: Array<{ text?: string }> };
export interface SubagentRuntime {
  run(p: { sessionKey: string; message: string; deliver?: boolean; idempotencyKey?: string }): Promise<{ runId: string }>;
  waitForRun(p: { runId: string; timeoutMs?: number }): Promise<RunResult>;
}
type Log = { info: (m: string) => void; warn: (m: string) => void; debug?: (m: string) => void };
export interface SelfWakerOptions {
  /** Agents this plugin serves, live. */
  agents: () => string[];
  /** Is self-waking on for this agent right now? Read from the live config, so switching it off needs no restart. */
  isOn: (agentId: string) => boolean;
  /** Other names an agent goes by ("Rowan" for id "labrowan"). */
  nameOf?: (agentId: string) => string | undefined;
  store: WakeStore;
  runtime: () => SubagentRuntime | undefined;
  log: Log;
  pulseMs: number;
}

const WAIT_MS = 5 * 60_000;
/** A turn still running after this is left to finish by itself; the wake is written off as "lost", not failed. */
const MAX_TURN_MS = 30 * 60_000;
/** After a cut-off, leave everyone alone this long: a gateway that is closing would eat one want after another. */
const HOLD_MS = 60_000;
/** Did a stop or restart cut the turn off? Nobody's fault, so never a failure. Refused calls carry the code; a run's own result only has the words. */
const cutOff = (err: unknown): boolean => {
  const e = err as { code?: unknown; retryable?: unknown; message?: unknown } | null;
  return (e?.code === "UNAVAILABLE" && e.retryable === true) || /during gateway restart|aborted for restart|request entry is closed|gateway is closing/i.test(typeof err === "string" ? err : String(e?.message ?? ""));
};
/** A first turn after this much quiet counts as "back" for notes like "wake me when Rowan's back". */
const BACK_AFTER_MS = 60 * 60_000;

const fields = (f: Record<string, unknown>) => `[xanima] ${JSON.stringify(f)}`;

// One pulse per process: OpenClaw can run register() again for a new runtime generation, and
// the newest one takes over instead of adding a second.
const PULSE = Symbol.for("xanima.selfWakePulse");
type Shared = { timer: NodeJS.Timeout | null; owner: SelfWaker | null };
const shared = (): Shared => { const g = globalThis as unknown as Record<symbol, Shared | undefined>; return (g[PULSE] ??= { timer: null, owner: null }); };

export class SelfWaker {
  private next = 0;
  private busy = false;
  private stopped = false;
  private holdUntil = 0;
  private warnedNoRuntime = false;
  private readonly lastTurn = new Map<string, number>();
  constructor(private readonly o: SelfWakerOptions) {}

  arm(): void {
    const s = shared();
    if (s.timer) clearInterval(s.timer);
    this.stopped = false;
    this.holdUntil = 0;
    s.owner = this;
    s.timer = setInterval(() => void this.pulse(), this.o.pulseMs);
    s.timer.unref?.();
    this.o.log.info(fields({ op: "self_wake", outcome: "armed", pulseSeconds: this.o.pulseMs / 1000, agents: this.o.agents().filter(this.o.isOn).join(",") }));
  }
  disarm(): void {
    this.stopped = true;
    const s = shared();
    if (s.owner !== this) return;
    if (s.timer) clearInterval(s.timer);
    s.timer = null;
    s.owner = null;
  }

  /** Ask each agent in turn, starting after the one woken last, until one wakes. Never throws. */
  async pulse(): Promise<void> {
    if (this.busy || this.stopped || Date.now() < this.holdUntil) return;
    this.busy = true;
    try {
      const on = this.o.agents().filter(this.o.isOn);
      if (!on.length) return;
      const rt = this.o.runtime();
      if (!rt?.run || !rt.waitForRun) {
        if (!this.warnedNoRuntime) this.o.log.warn(fields({ op: "self_wake", outcome: "unavailable", note: "this OpenClaw has no api.runtime.subagent.run, so nobody can wake themselves" }));
        this.warnedNoRuntime = true;
        return;
      }
      for (let i = 0; i < on.length; i++) {
        const agentId = on[(this.next + i) % on.length]!;
        const c = await this.o.store.claim(agentId);
        if (!c?.wake) continue;
        this.next = (this.next + i + 1) % on.length;
        void this.turn(rt, agentId, c.wake);
        return;
      }
    } catch (err) {
      this.o.log.warn(fields({ op: "self_wake.pulse", outcome: "error", error: String(err) }));
    } finally { this.busy = false; }
  }

  private async turn(rt: SubagentRuntime, agentId: string, wake: core.WakeOrder): Promise<void> {
    this.o.log.info(fields({ agentId, op: "self_wake", outcome: "woke", for: wake.reason, kind: wake.kind, urge: round(wake.urge), line: round(wake.line) }));
    const r = await this.run(rt, agentId, wake).catch((err: unknown): core.FinishInput => ({ ok: false, error: err instanceof Error ? err.message : String(err), interrupted: this.stopped || cutOff(err) }));
    if (r.interrupted) this.holdUntil = Date.now() + HOLD_MS;
    try {
      const f = await this.o.store.finish(agentId, wake.id, r);
      this.o.log.info(fields({ agentId, op: "self_wake", outcome: f?.outcome ?? "not_reported", ...(r.error ? { error: r.error } : {}) }));
      if (f?.paused && !r.ok) this.o.log.warn(fields({ agentId, op: "self_wake.paused", outcome: "stopped", reason: f.pausedReason, note: `after fixing it: /selfwake start ${agentId}` }));
    } catch (err) {
      this.o.log.warn(fields({ agentId, op: "self_wake.finish", outcome: "error", error: String(err) }));
    }
  }
  private async run(rt: SubagentRuntime, agentId: string, wake: core.WakeOrder): Promise<core.FinishInput> {
    const { runId } = await rt.run({ sessionKey: selfWakeSessionKey(agentId), message: wake.prompt, deliver: false, idempotencyKey: `xanima-wake:${wake.id}` });
    for (const until = Date.now() + MAX_TURN_MS; Date.now() < until && !this.stopped;) {
      const r = await rt.waitForRun({ runId, timeoutMs: WAIT_MS });
      if (r.status === "error") return { ok: false, error: r.error || "the turn failed", interrupted: this.stopped || cutOff(r.error ?? "") };
      if (r.status === "ok") return { ok: true, text: r.terminalReply?.text ?? (r.payloads ?? []).map((p) => p.text ?? "").join("\n").trim() };
    }
    return { ok: false, interrupted: true, error: "still running after 30 minutes; left to finish by itself" };
  }

  /** agent_end: a real turn after an hour of quiet is "<name> is back" for whoever asked to be woken then. */
  async noteTurn(agentId: string, ctx: { sessionKey?: string; trigger?: string } | undefined): Promise<void> {
    if (ctx?.trigger === "heartbeat" || ctx?.trigger === "memory" || isHeartbeatSessionKey(ctx?.sessionKey)) return;
    const now = Date.now(), last = this.lastTurn.get(agentId);
    this.lastTurn.set(agentId, now);
    if (last !== undefined && now - last < BACK_AFTER_MS) return;
    const names = [...new Set([agentId, this.o.nameOf?.(agentId)].filter((n): n is string => !!n))];
    for (const other of this.o.agents()) {
      if (other === agentId || !this.o.isOn(other)) continue;
      for (const n of names) try { await this.o.store.signal(other, `${n} is back`); } catch { /* the next return signals again */ }
    }
  }

  /** `/selfwake [status | stop | start] [agent]` */
  async command(args: string | undefined, senderIsOwner: boolean | undefined): Promise<string> {
    const [verb = "status", who] = (args ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = this.o.agents().filter(this.o.isOn);
    if (!["status", "stop", "start"].includes(verb)) return "Use /selfwake status, /selfwake stop or /selfwake start, with an agent's id after it for just one.";
    if (verb !== "status" && senderIsOwner === false) return "Only the owner can stop or start self-waking.";
    if (who && !all.some((a) => a.toLowerCase() === who)) return `${who} is not one of the agents that can wake themselves (${all.join(", ") || "none"}).`;
    const them = who ? all.filter((a) => a.toLowerCase() === who) : all;
    if (!them.length) return "No agent is set to wake itself.";
    if (verb === "stop") { for (const a of them) await this.o.store.stop(a, "stopped by the owner"); return `Stopped: ${them.join(", ")}. A turn that is already running will finish.`; }
    if (verb === "start") { for (const a of them) await this.o.store.start(a); return `Started: ${them.join(", ")}.`; }
    const lines: string[] = [];
    for (const a of them) {
      const s = await this.o.store.status(a);
      if (!s) { lines.push(`${a}: can't be read right now`); continue; }
      const last = s.recent.at(-1);
      lines.push(`${a}: ${s.paused ? `stopped (${s.pausedReason})` : "on"}, ${s.last24h} wakes in 24h${s.dailyMax === null ? ", no cap" : ` of ${s.dailyMax}`}${last ? `, last for: ${last.reason} (${last.status})` : ""}`);
    }
    return lines.join("\n");
  }
}
const round = (n: number) => Math.round(n * 100) / 100;

/** Brains opened by this process (brainMode local). */
export function localWakeStore(configFor: (agentId: string) => Partial<core.BrainConfig>): WakeStore {
  return {
    claim: (a) => core.claimWake(a, configFor(a)),
    finish: (a, id, r) => core.finishWake(a, configFor(a), id, r),
    signal: (a, e) => core.signalWake(a, configFor(a), e),
    stop: (a, reason) => core.pauseWakes(a, reason),
    start: (a) => core.resumeWakes(a),
    status: (a) => core.wakeStatus(a, configFor(a)),
  };
}
/** The brain service (brainMode remote): the same checks behind `brain_wake`, with the service's own innerLife config. */
export function remoteWakeStore(call: (agentId: string, args: Record<string, unknown>) => Promise<{ text: string; isError?: boolean } | null>): WakeStore {
  const json = async <T>(a: string, args: Record<string, unknown>): Promise<T | null> => {
    const r = await call(a, args);
    if (!r || r.isError) return null; // unreachable, or a service without brain_wake
    try { return JSON.parse(r.text) as T; } catch { return null; }
  };
  return {
    claim: (a) => json(a, { action: "claim" }),
    finish: (a, id, r) => json(a, { action: "finish", wake_id: id, ok: r.ok, ...(r.text ? { text: r.text.slice(0, 2000) } : {}), ...(r.error ? { error: r.error.slice(0, 200) } : {}), ...(r.interrupted ? { interrupted: true } : {}) }),
    signal: (a, event) => json(a, { action: "signal", event }),
    stop: (a, reason) => json(a, { action: "stop", reason }),
    start: (a) => json(a, { action: "start" }),
    status: (a) => json(a, { action: "status" }),
  };
}

type HostApi = {
  runtime?: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on: (hook: string, handler: (event: any, ctx: any) => unknown) => void;
  registerCommand?: (c: { name: string; description: string; acceptsArgs: boolean; requireAuth: boolean; handler: (ctx: { args?: string; senderIsOwner?: boolean }) => Promise<{ text: string }> }) => void;
  lifecycle: { registerRuntimeLifecycle: (l: { id: string; description?: string; cleanup?: (ctx: { reason: string }) => void }) => void };
};
/**
 * Wire self-waking for one registration. Does nothing at all unless innerLife.selfWake is on.
 * `liveInner` is re-read on every pulse; `store` is given the same view.
 */
export function registerSelfWake(api: HostApi, o: {
  innerLife: unknown; liveInner: () => unknown; agents: () => string[]; nameOf?: (agentId: string) => string | undefined; log: Log;
  store: WakeStore; resolveAgentId: (ctx: unknown) => string;
}): SelfWaker | null {
  const inner = (v: unknown) => ({ innerLife: v }) as Partial<core.BrainConfig>;
  if (!core.selfWakeConfig(inner(o.innerLife)).enabled || !core.innerLifeEnabled(inner(o.innerLife))) return null;
  const raw = (o.innerLife as { selfWake?: { pulseSeconds?: unknown } | boolean }).selfWake;
  const secs = raw && typeof raw === "object" ? Number(raw.pulseSeconds ?? 60) : 60;
  const waker = new SelfWaker({
    agents: o.agents, isOn: (a) => core.selfWakeOn(inner(o.liveInner()), a), nameOf: o.nameOf, store: o.store, log: o.log,
    runtime: () => (api.runtime as { subagent?: SubagentRuntime } | undefined)?.subagent,
    pulseMs: Math.max(1, Number.isFinite(secs) ? secs : 60) * 1000,
  });
  api.on("gateway_start", () => { waker.arm(); });
  api.on("gateway_stop", () => { waker.disarm(); });
  api.on("agent_end", (_e, ctx: { sessionKey?: string; trigger?: string }) => { void waker.noteTurn(o.resolveAgentId(ctx), ctx); });
  // `restart` keeps the pulse: a citizen alone has no next turn to re-arm it, and a new
  // generation takes it over in arm(). Every other reason means the plugin is going away.
  api.lifecycle.registerRuntimeLifecycle({ id: "xanima-self-wake", description: "xanima self-wake pulse", cleanup: ({ reason }) => { if (reason !== "restart") waker.disarm(); } });
  api.registerCommand?.({
    name: "selfwake", description: "Agents that wake themselves: status, stop or start (all, or one agent id)", acceptsArgs: true, requireAuth: true,
    handler: async (ctx) => ({ text: await waker.command(ctx.args, ctx.senderIsOwner) }),
  });
  return waker;
}
