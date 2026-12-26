// Contact (innerLife.selfWake.contact, off by default): finds out that an agent has something
// unread and tells its brain, so the next pulse can wake it (xanima-core's inner-contact).
//
// Two kinds of source, both read once per pulse and both set by the owner in the config:
//
//   alerts  a phone service (or anything else) that says who has something unread:
//             GET <url>  ->  { "alerts": [ { "to": "moss", "chat": "c1", "kind": "text", "from": "citizen", "count": 4 } ] }
//           `count` is how many messages that agent has received in that chat, ever. A `file`
//           with the same JSON works too, for something running on the same computer.
//   feeds   a public feed with { "posts": [ { id, author, at, body, replies? } ] }. A post or a
//           comment with "@Name" in it is an alert for that agent.
//
// Everything read here is outside content. Only the fields above are used, each one checked,
// and no text from it is logged, kept or put in a prompt.

import { open } from "node:fs/promises";
import * as core from "xanima-core";

export interface AlertSource { url?: string; file?: string; /** Name of the environment variable that holds the bearer token. */ tokenEnv?: string }
export interface FeedSource { url: string; /** Names on that feed that only the owner can have. Their posts count as the owner's. */ ownerNames?: string[] }
type Log = { warn: (m: string) => void };
export interface ContactWatchOptions {
  /** innerLife.selfWake.contact as the config file has it now. */
  live: () => unknown;
  agents: () => string[];
  isOn: (agentId: string) => boolean;
  nameOf?: (agentId: string) => string | undefined;
  /** true = news to that brain, false = not, null = the brain could not be asked. */
  record: (agentId: string, a: core.ContactAlert) => Promise<boolean | null> | boolean | null;
  log: Log;
}

const TIMEOUT_MS = 5000;
const MAX_BYTES = 256 * 1024;
const MAX_ALERTS = 500;
const MAX_SOURCES = 5;
/** Posts older than this are not news, so turning this on does not wake anyone for last week. */
const FEED_FRESH_MS = 60 * 60_000;

const sources = <T>(v: unknown): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object").slice(0, MAX_SOURCES) as T[] : []);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class ContactWatch {
  /** Last count passed on, so an unread text costs nothing after the first look. */
  private readonly told = new Map<string, number>();
  private readonly failing = new Set<string>();
  constructor(private readonly o: ContactWatchOptions) {}

  /** Look at every source once. Returns the agents that have something new. Never throws. */
  async check(now = Date.now()): Promise<string[]> {
    const c = this.o.live() as { alerts?: unknown; feeds?: unknown } | null;
    if (!c || typeof c !== "object") return [];
    const on = this.o.agents().filter(this.o.isOn);
    if (!on.length) return [];
    const found = (await Promise.all([
      ...sources<AlertSource>(c.alerts).map((s, i) => this.read(`alerts[${i}]`, async () => this.fromAlerts(await load(s), on))),
      ...sources<FeedSource>(c.feeds).map((s, i) => this.read(`feeds[${i}]`, async () => this.fromFeed(await load({ url: s.url }), s, on, now))),
    ])).flat();
    const news = new Set<string>();
    for (const { agentId, alert } of found) {
      const key = `${agentId}\n${alert.kind}\n${alert.from}\n${alert.chat}`;
      if (this.told.get(key) === alert.count) continue;
      try {
        const r = await this.o.record(agentId, alert);
        if (r === null) continue; // ask again next time
        this.told.set(key, alert.count);
        if (r) news.add(agentId);
      } catch (err) { this.o.log.warn(`[xanima] ${JSON.stringify({ agentId, op: "contact.record", outcome: "error", error: String(err) })}`); }
    }
    return [...news];
  }

  /** One source that is down must not stop the others, or fill the log: it is reported when it starts failing. */
  private async read<T>(name: string, f: () => Promise<T[]>): Promise<T[]> {
    try { const r = await f(); this.failing.delete(name); return r; }
    catch (err) {
      if (!this.failing.has(name)) this.o.log.warn(`[xanima] ${JSON.stringify({ op: "contact.read", source: name, outcome: "error", error: err instanceof SourceError ? err.message : "could not be read" })}`);
      this.failing.add(name);
      return [];
    }
  }

  private fromAlerts(j: unknown, on: string[]): Array<{ agentId: string; alert: core.ContactAlert }> {
    const list = (j as { alerts?: unknown } | null)?.alerts;
    if (!Array.isArray(list)) throw new SourceError("no alerts list in it");
    const who = new Map<string, string>();
    for (const a of on) for (const n of this.names(a)) who.set(n.toLowerCase(), a);
    return list.slice(0, MAX_ALERTS).flatMap((x: Partial<core.ContactAlert> & { to?: unknown } | null) => {
      const agentId = who.get(String(x?.to ?? "").trim().toLowerCase());
      return x && agentId ? [{ agentId, alert: { kind: x.kind!, from: x.from!, chat: x.chat!, count: x.count! } }] : []; // the brain refuses what makes no sense
    });
  }

  private fromFeed(j: unknown, s: FeedSource, on: string[], now: number): Array<{ agentId: string; alert: core.ContactAlert }> {
    const posts = (j as { posts?: unknown } | null)?.posts;
    if (!Array.isArray(posts)) throw new SourceError("no posts list in it");
    const host = new URL(s.url).host, owners = (Array.isArray(s.ownerNames) ? s.ownerNames : []).map((n) => String(n).trim().toLowerCase());
    type Item = { human?: { name?: unknown }; author?: unknown; at?: unknown; body?: unknown; replies?: unknown };
    const items = (posts as Item[]).slice(0, MAX_ALERTS).flatMap((p) => [p, ...(Array.isArray(p?.replies) ? (p.replies as Item[]).slice(0, 100) : [])]);
    const all = this.o.agents(), latest = new Map<string, { agentId: string; alert: core.ContactAlert }>();
    for (const it of items) {
      const at = typeof it?.at === "string" ? Date.parse(it.at) : NaN;
      if (typeof it?.body !== "string" || typeof it.author !== "string" || !(at > now - FEED_FRESH_MS && at <= now + 60_000)) continue;
      const author = it.author.toLowerCase();
      const from: core.ContactFrom = author === "mayor" || author === "owner" || (author === "human" && owners.includes(String(it.human?.name ?? "").trim().toLowerCase())) ? "owner" : all.some((a) => this.names(a).some((n) => n.toLowerCase() === author)) ? "citizen" : "visitor";
      for (const agentId of on) {
        const names = this.names(agentId);
        if (names.some((n) => n.toLowerCase() === author)) continue; // their own post
        if (!names.some((n) => new RegExp(`(?<![\\p{L}\\p{N}_@])@${escape(n)}(?![\\p{L}\\p{N}_-])`, "iu").test(it.body as string))) continue;
        const key = `${agentId}\n${from}`, seen = latest.get(key);
        // The time of the newest @ is a count that only goes up.
        if (!seen || seen.alert.count < at) latest.set(key, { agentId, alert: { kind: "mention", from, chat: `feed:${host}`.slice(0, 100), count: at } });
      }
    }
    return [...latest.values()];
  }

  private names(agentId: string): string[] { return [agentId, this.o.nameOf?.(agentId)?.trim()].filter((n): n is string => !!n); }
}

/** Safe to log: written here, never from what was read. */
class SourceError extends Error {}

async function load(s: AlertSource): Promise<unknown> {
  const text = s.file ? await readFile(s.file) : await get(s);
  try { return JSON.parse(text); } catch { throw new SourceError("not JSON"); }
}
async function readFile(path: string): Promise<string> {
  const f = await open(path, "r");
  try {
    if ((await f.stat()).size > MAX_BYTES) throw new SourceError("too big");
    return await f.readFile("utf8");
  } finally { await f.close(); }
}
async function get(s: AlertSource): Promise<string> {
  let u: URL;
  try { u = new URL(String(s.url)); } catch { throw new SourceError("needs a url or a file"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname))) throw new SourceError("only https, or http on this computer");
  const token = s.tokenEnv ? process.env[s.tokenEnv] : undefined;
  if (s.tokenEnv && !token) throw new SourceError(`the environment variable ${s.tokenEnv} is not set`);
  // A redirect could carry the token somewhere else, so there are none.
  const r = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (!r.ok) throw new SourceError(`answered ${r.status}`);
  let size = 0; const parts: Uint8Array[] = [];
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) { if ((size += p.length) > MAX_BYTES) throw new SourceError("too big"); parts.push(p); }
  return Buffer.concat(parts).toString("utf8");
}
