// People of a world who each have a Xanima brain of their own, without OpenClaw.
//
// An agent that works for somebody needs a gateway, channels and tools. Somebody who only lives in a
// world needs a brain, a body and a model to think with. So this is one small program for all of
// them. It uses the same SelfWaker and World as the plugin: they wake for the same reasons, act
// through the same door, and the world can't tell the difference.
//
//   - Every resident has their own brain file, their own key for the world, and wants of their own.
//   - Nobody is woken while the world doesn't answer for them. A world that is switched off costs nothing.
//   - The brains belong in a folder of their own. A brain that wasn't born here is never touched.

import { randomUUID } from "node:crypto";
import * as core from "xanima-core";
import { SelfWaker, localWakeStore } from "../self-wake.js";
import { World } from "../world.js";
import type { ResidentsConfig } from "./config.js";
import { Minds } from "./mind.js";
import { Model } from "./model.js";
import { Waits, fitted, isOpen, refused, shopOf, staysFor } from "./town.js";

const BORN = "resident:born", SHOP = "resident:shop", SLEEP_CHECK_MS = 60 * 60_000, STOP_WAIT_MS = 15_000, AWAY_MS = 10_000;
type Log = { info: (m: string) => void; warn: (m: string) => void };

export class Residents {
  readonly model: Model;
  readonly waker: SelfWaker;
  readonly world: World;
  private readonly minds: Minds;
  private timer: NodeJS.Timeout | null = null;
  private sleeping: Promise<void> | null = null;
  private stopped = false;
  /** Who isn't in the world right now, and when to look again. */
  private readonly away = new Map<string, number>();
  private readonly cfg: core.BrainConfig;

  constructor(private readonly o: ResidentsConfig, private readonly log: Log) {
    process.env["XANIMA_DATA_DIR"] = o.dataDir;
    this.cfg = { ...core.DEFAULT_CONFIG, innerLife: { ...o.innerLife, selfWake: { ...(o.innerLife["selfWake"] as object), world: o.world } } } as core.BrainConfig;
    const configFor = () => this.cfg, store = localWakeStore(configFor), ids = o.residents.map((r) => r.id);
    this.model = new Model(o.model, o.dataDir, log);
    this.world = new World({ live: () => o.world, fit: (w, a) => { this.shop(a, shopOf(w)); return fitted(w, this.nameOf(a), this.waits(a).idOf(w), this.model.forStrangers(a), this.model.forNeighbors(a) ? [] : o.residents.filter((r) => r.id !== a).map((r) => r.name)); }, forgets: true, stays: staysFor, refused: (act, why, after, where) => refused(act, why, after, where), moves: store.moves, intent: store.intent, habits: store.habits, say: store.say, later: (a, ms) => this.waker.later(a, ms), log });
    this.minds = new Minds({
      residents: o.residents, ...(o.owner ? { owner: o.owner } : {}), configFor, model: this.model, log, where: (a) => this.world.where(a), asSaid: (a) => this.world.asSaid(a), thinking: (a) => this.world.thinking(a),
      started: (a, s) => this.waker.turnStarted(a, s), ended: (a, s, well) => this.waker.noteTurn(a, { sessionKey: s }, well),
    });
    this.waker = new SelfWaker({
      agents: () => ids, nameOf: (a) => this.nameOf(a), isOn: (a) => !this.stopped && Date.now() >= (this.away.get(a) ?? 0) && this.model.ready(a), log, world: this.world, runtime: () => this.minds,
      host: { id: `residents:${o.dataDir}`.slice(0, 200), run: randomUUID() }, pulseMs: o.pulseSeconds * 1000,
      // Without a body in the world there is nothing to wake up to. Whoever runs it may have switched them off: look again in a moment.
      store: { ...store, claim: (a, busy, where) => { if (where.world) return store.claim(a, busy, where); this.away.set(a, Date.now() + AWAY_MS); return null; } },
    });
  }

  /** The shop has opened or closed, at its hour or because somebody did it. It comes to mind at once, and what they do about it is theirs. */
  private shop(id: string, now: string): void {
    const was = this.shops.get(id) ?? core.getMeta(id, SHOP) ?? "";
    if (!now || now === was) return;
    this.shops.set(id, now);
    core.setMeta(id, SHOP, now);
    if (!was && !isOpen(now)) return; // the first they know of it, and there is nothing to do
    const what = isOpen(now) ? "go to work, unless something matters more right now" : "finish up there, the time after that is yours";
    void core.dispatchBrainTool("brain_inner", id, { action: "wake_me", what, on: now }, this.cfg, "residents")
      .then(() => core.signalWake(id, this.cfg, now))
      .then((n) => this.log.info(`[xanima] ${JSON.stringify({ agentId: id, op: "residents.shop", outcome: n ? "ok" : "refused" })}`))
      .catch((err: unknown) => this.log.warn(`[xanima] ${JSON.stringify({ agentId: id, op: "residents.shop", outcome: "error", error: String(err).slice(0, 200) })}`));
  }
  private nameOf(id: string): string | undefined { return this.o.residents.find((r) => r.id === id)?.name; }
  private waits(id: string): Waits { let w = this.waiting.get(id); if (!w) this.waiting.set(id, w = new Waits()); return w; }
  private readonly waiting = new Map<string, Waits>();
  private readonly shops = new Map<string, string>();

  /** First day for whoever is new. Throws when a brain in that folder is somebody else's. */
  async born(): Promise<void> {
    for (const r of this.o.residents) {
      core.getDb(r.id);
      if (core.getMeta(r.id, BORN)) continue;
      if (core.getSelfModel(r.id)?.identity) throw new Error(`the brain of ${r.id} in dataDir wasn't made by this program. Give the residents a folder of their own`);
      core.updateSelfModelField(r.id, "identity", r.who);
      // Whoever is new somewhere looks around first. Everything after that is up to them.
      await core.dispatchBrainTool("brain_inner", r.id, { action: "wake_me", what: r.settled ? "see what the day is like" : "have a look around: this is your first day here", at: Date.now() + 1000 }, this.cfg, "residents");
      core.setMeta(r.id, BORN, new Date().toISOString());
      this.log.info(`[xanima] ${JSON.stringify({ agentId: r.id, op: "residents.born", outcome: "ok" })}`);
    }
  }
  async start(): Promise<void> {
    await this.born();
    core.setSubagentRunner(async ({ message }) => ({ text: (await this.model.ask(this.asleep, [{ role: "user", content: message }])).text }));
    // Stopped after failures of an earlier run: whoever starts this again has looked at it.
    for (const { id } of this.o.residents) if (core.wakeStatus(id, this.cfg)?.paused) core.resumeWakes(id);
    this.waker.arm();
    this.timer = setInterval(() => void this.sleep(), SLEEP_CHECK_MS);
  }
  private asleep = "";
  /** What a night does for a memory. The brain says who needs it: at most every few hours, and only after something happened. One at a time. */
  sleep(): Promise<void> {
    return (this.sleeping ??= (async () => {
      for (const { id } of this.o.residents) {
        if (this.stopped) return;
        try { this.asleep = id; if (core.shouldConsolidate(id, this.cfg)) await core.runConsolidation(id, this.cfg, this.log); }
        catch (err) { this.log.warn(`[xanima] ${JSON.stringify({ agentId: id, op: "residents.sleep", outcome: "error", error: String(err).slice(0, 200) })}`); }
      }
    })().finally(() => { this.sleeping = null; }));
  }
  /** Lets whoever is thinking finish, for a moment, and closes the brains. */
  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.stopped = true;
    let t: NodeJS.Timeout | undefined;
    await Promise.race([Promise.allSettled([this.minds.quiet(), this.sleeping]).then(() => new Promise((r) => setTimeout(r, 100))), new Promise((r) => { t = setTimeout(r, STOP_WAIT_MS); })]);
    clearTimeout(t);
    this.waker.disarm();
    core.setSubagentRunner(null);
    core.closeAllDbs();
  }
  /** Does the world answer for each of them? Asks no model, and nobody does anything. */
  async check(): Promise<Array<{ id: string; there: boolean }>> {
    const out = [];
    for (const { id } of this.o.residents) out.push({ id, there: (await this.world.where(id)) !== undefined });
    return out;
  }
}
