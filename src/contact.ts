// Contact (innerLife.selfWake.contact, off by default): finds out that an agent has something
// unread and tells its brain, so the next pulse can wake it (xanima-core's inner-contact).
//
// Its sources are read once per pulse, and all of them are set by the owner in the config:
//
//   alerts  a phone service (or anything else) that says who has something unread:
//             GET <url>  ->  { "alerts": [ { "to": "moss", "chat": "c1", "kind": "text", "from": "citizen", "count": 4 } ] }
//           `count` is how many messages that agent has received in that chat, ever. A `file`
//           with the same JSON works too, for something running on the same computer.
//           It may also say what happened, for whoever set a trigger on it (brain_inner wake_me):
//             { "events": [ { "id": "e1", "what": "Rowan is home", "at": "2026-11-02T12:00:00Z", "to"?: "moss" } ] }
//           A service that lists phones is understood too (`method: "POST"` if it wants that):
//             { "phones": [ { "who": "Moss", "chats": [ { "chat": "9f3c", "group": false, "from": "citizen", "unread": 2, "n": 1798300000000 } ] } ] }
//           `n` only has to go up. "mayor" is the owner. One key covers every phone there, so
//           whatever is not for an agent that is switched on is dropped right here.
//   mailboxes  a folder for each agent with one file for each letter. A new file is new mail.
//   feeds   a public feed with { "posts": [ { id, author, at, body, replies? } ] }. A post or a
//           comment with "@Name" in it is an alert for that agent.
//
// Everything read here is outside content. Only the fields above are used, each one checked,
// and no text from it is logged, kept or put in a prompt. (feed-news.ts, which tells an agent who
// answered it, does pass on a short quote.)

import { open, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import * as core from "xanima-core";

export interface AlertSource { url?: string; file?: string; /** How the url is asked. Default GET. */ method?: "GET" | "POST"; /** Name of the environment variable that holds the bearer token. */ tokenEnv?: string }
export interface MailboxSource { /** The folder new letters arrive in. "{agent}" stands for the agent's id. */ dir: string; /** Who the letters are from, for the limits. Default "citizen". */ from?: core.ContactFrom }
export interface FeedSource { url: string; /** Names on that feed that only the owner can have. Their posts count as the owner's. */ ownerNames?: string[] }
type Log = { warn: (m: string) => void };
export interface ContactWatchOptions {
  /** innerLife.selfWake.contact as the config file has it now. */
  live: () => unknown;
  agents: () => string[];
  isOn: (agentId: string) => boolean;
  nameOf?: (agentId: string) => string | undefined;
  /** Another name of theirs. */
  alsoNamed?: (agentId: string) => string | undefined;
  /** true = news to that brain, false = not, null = the brain could not be asked. */
  record: (agentId: string, a: core.ContactAlert) => Promise<boolean | null> | boolean | null;
  /** Something happened. How many triggers it set off, null = the brain could not be asked. */
  signal: (agentId: string, event: string) => Promise<number | null> | number | null;
  /** A feed was read: for whoever else wants to know what is on it. */
  sawFeed?: (url: string, feed: unknown) => void;
  log: Log;
}

const TIMEOUT_MS = 5000;
/** A busy feed with all its answers is a few hundred KB. */
const MAX_BYTES = 1024 * 1024;
const MAX_ALERTS = 500;
const MAX_SOURCES = 5;
/** Posts older than this are not news, so turning this on does not wake anyone for last week. */
const FEED_FRESH_MS = 60 * 60_000;
/** Letters wait longer: one that came while the computer was off should still be found. */
const MAIL_FRESH_MS = 24 * 60 * 60_000;
const MAX_LETTERS = 2000;
const MAX_EVENTS_SEEN = 5000;

const sources = <T>(v: unknown): T[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object").slice(0, MAX_SOURCES) as T[] : []);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class ContactWatch {
  /** Last count passed on, so an unread text costs nothing after the first look. */
  private readonly told = new Map<string, number>();
  private readonly failing = new Set<string>();
  /** Who was found to have no phone, and said so. */
  private readonly phoneless = new Set<string>();
  /** Unread texts when a phone was last looked at, by chat: what came since is new. */
  private readonly unread = new Map<string, { n: number; unread: number }>();
  /** The newest letter seen, by agent and mailbox. */
  private readonly mail = new Map<string, number>();
  /** Events already passed on, by agent. */
  private readonly seen = new Set<string>();
  constructor(private readonly o: ContactWatchOptions) {}

  /** Look at every source once. Returns the agents that have something new. Never throws. */
  async check(now = Date.now()): Promise<string[]> {
    const c = this.o.live() as { alerts?: unknown; feeds?: unknown; mailboxes?: unknown } | null;
    if (!c || typeof c !== "object") return [];
    const on = this.o.agents().filter(this.o.isOn);
    if (!on.length) return [];
    const news = new Set<string>();
    const found = (await Promise.all([
      ...sources<AlertSource>(c.alerts).map((s, i) => this.read(`alerts[${i}]`, async () => { const j = await load(s); await this.events(j, `alerts[${i}]`, on, now, news); return this.fromAlerts(j, on, i); })),
      ...sources<MailboxSource>(c.mailboxes).map((s, i) => this.read(`mailboxes[${i}]`, () => this.fromMailbox(s, i, on, now))),
      ...sources<FeedSource>(c.feeds).map((s, i) => this.read(`feeds[${i}]`, async () => { const j = await load({ url: s.url }); this.o.sawFeed?.(s.url, j); return this.fromFeed(j, s, on, now); })),
    ])).flat();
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

  private fromAlerts(j: unknown, on: string[], i: number): Array<{ agentId: string; alert: core.ContactAlert }> {
    const all = j as { alerts?: unknown; events?: unknown; phones?: unknown } | null, list = all?.alerts;
    if (Array.isArray(all?.phones)) return this.fromPhones(all.phones, on, i);
    if (list === undefined && Array.isArray(all?.events)) return [];
    if (!Array.isArray(list)) throw new SourceError("no alerts list in it");
    const who = this.byName(on);
    return list.slice(0, MAX_ALERTS).flatMap((x: Partial<core.ContactAlert> & { to?: unknown } | null) => {
      const agentId = who.get(String(x?.to ?? "").trim().toLowerCase());
      return x && agentId ? [{ agentId, alert: { kind: x.kind!, from: x.from!, chat: x.chat!, count: x.count! } }] : []; // the brain refuses what makes no sense
    });
  }

  /**
   * Phones and what is unread on each. A chat's mark means nothing on another phone, so there is
   * no telling which phones share a group: all groups of one service count as one here, and
   * whoever is in any of them answers one after the other instead of all at once.
   */
  private fromPhones(phones: unknown[], on: string[], i: number): Array<{ agentId: string; alert: core.ContactAlert }> {
    const out = new Map<string, { agentId: string; alert: core.ContactAlert & { messages: number } }>();
    type Phone = { who?: unknown; chats?: unknown } | null;
    type Chat = { chat?: unknown; group?: unknown; from?: unknown; unread?: unknown; n?: unknown } | null;
    for (const p of phones.slice(0, MAX_ALERTS) as Phone[]) {
      const agentId = typeof p?.who === "string" ? this.whosePhone(p.who) : undefined;
      if (!agentId || !on.includes(agentId) || !Array.isArray(p!.chats)) continue;
      for (const c of p!.chats.slice(0, 100) as Chat[]) {
        if (typeof c?.chat !== "string" || !c.chat || c.chat.length > 60 || !Number.isSafeInteger(c.n) || (c.n as number) < 1) continue;
        const n = c.n as number, unread = Number.isSafeInteger(c.unread) && (c.unread as number) > 0 ? (c.unread as number) : 1;
        const mark = `${agentId}\n${i}\n${c.chat}`, last = this.unread.get(mark);
        const came = !last ? unread : n <= last.n ? 0 : unread > last.unread ? unread - last.unread : unread;
        this.unread.set(mark, { n, unread });
        const kind = c.group === true ? "group" : "text", chat = kind === "group" ? `phones:${i}:groups` : `phones:${i}:${c.chat}`, key = `${agentId}\n${chat}`;
        const from: core.ContactFrom = c.from === "mayor" || c.from === "owner" ? "owner" : c.from === "citizen" ? "citizen" : "visitor", a = out.get(key)?.alert;
        out.set(key, { agentId, alert: { kind, chat, count: Math.max(n, a?.count ?? 0), messages: came + (a?.messages ?? 0), from: a && core.CONTACT_FROM.indexOf(a.from) > core.CONTACT_FROM.indexOf(from) ? a.from : from } });
      }
    }
    // A service may list only the phones with something unread, so somebody missing means nothing by itself. A phone that is nobody's here does.
    const strays = phones.some((p) => typeof (p as Phone)?.who === "string" && !this.whosePhone((p as { who: string }).who));
    for (const a of strays ? on : []) {
      if (this.phoneless.has(a) || phones.some((p) => typeof (p as Phone)?.who === "string" && this.whosePhone((p as { who: string }).who) === a)) continue;
      this.phoneless.add(a); // once, not with every pulse
      this.o.log.warn(`[xanima] ${JSON.stringify({ agentId: a, op: "contact.phone", outcome: "none", source: `alerts[${i}]`, names: this.names(a), note: "a phone there has a name no agent here goes by; if it is this agent's, its texts wake nobody" })}`);
    }
    for (const k of this.unread.keys()) { if (this.unread.size <= MAX_EVENTS_SEEN) break; this.unread.delete(k); }
    return [...out.values()].map((x) => ({ ...x, alert: { ...x.alert, messages: Math.max(1, x.alert.messages) } }));
  }

  /** Things that happened. Each one is passed on once, and only to ask whose own trigger it matches. */
  private async events(j: unknown, source: string, on: string[], now: number, news: Set<string>): Promise<void> {
    const list = (j as { events?: unknown } | null)?.events;
    if (!Array.isArray(list)) return;
    for (const e of list.slice(0, MAX_ALERTS) as Array<{ id?: unknown; what?: unknown; at?: unknown; to?: unknown } | null>) {
      const at = typeof e?.at === "string" ? Date.parse(e.at) : NaN;
      if (!e || typeof e.what !== "string" || !e.what || e.what.length > 200 || e.id === undefined || !(at > now - FEED_FRESH_MS && at <= now + 60_000)) continue;
      const to = e.to === undefined ? null : String(e.to).trim().toLowerCase();
      for (const a of on) {
        if (to !== null && !this.names(a).some((n) => n.toLowerCase() === to)) continue;
        const key = `${a}\n${source}\n${String(e.id).slice(0, 100)}`;
        if (this.seen.has(key)) continue;
        const n = await this.o.signal(a, e.what);
        if (n === null) continue; // ask again next time
        this.seen.add(key);
        if (n > 0) news.add(a);
      }
    }
    for (const k of this.seen) { if (this.seen.size <= MAX_EVENTS_SEEN) break; this.seen.delete(k); }
  }

  /** The time of the newest letter is a count that only goes up. Putting a letter away can only lower it, and that wakes nobody. */
  private async fromMailbox(s: MailboxSource, i: number, on: string[], now: number): Promise<Array<{ agentId: string; alert: core.ContactAlert }>> {
    if (typeof s.dir !== "string" || !s.dir.includes("{agent}")) throw new SourceError("dir needs {agent} in it, the folder of each agent");
    const from = core.CONTACT_FROM.includes(s.from as never) ? s.from! : "citizen", out: Array<{ agentId: string; alert: core.ContactAlert }> = [];
    let there = 0;
    for (const agentId of on) {
      if (!/^[\w-][\w.-]*$/.test(agentId)) continue;
      const dir = s.dir.replaceAll("{agent}", agentId);
      let files: string[];
      try { files = (await readdir(dir, { withFileTypes: true })).filter((f) => f.isFile() && !f.name.startsWith(".")).map((f) => f.name); there++; }
      catch { continue; } // no mailbox for this one
      if (files.length > MAX_LETTERS) throw new SourceError(`more than ${MAX_LETTERS} letters in one mailbox`);
      let newest = 0;
      for (const f of files) try { newest = Math.max(newest, Math.floor((await stat(join(dir, f))).mtimeMs)); } catch { /* put away just now */ }
      const key = `${agentId}\n${i}`;
      if (newest <= Math.max(now - MAIL_FRESH_MS, this.mail.get(key) ?? 0)) continue;
      this.mail.set(key, newest);
      out.push({ agentId, alert: { kind: "mail", from, chat: `mailbox:${i}`, count: newest } });
    }
    if (!there) throw new SourceError("no such folder for any agent");
    return out;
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

  /**
   * The name on a phone can be longer than the agent's, with a title in front. An exact name goes first,
   * then the one agent whose name is a word in it. Every agent counts here, also those that are switched
   * off, so that nobody gets another's texts. For phones only: on a feed anybody can pick a name.
   */
  private whosePhone(who: string): string | undefined {
    const name = who.trim().slice(0, 200), all = this.o.agents(), exact = this.byName(all).get(name.toLowerCase());
    if (exact) return exact;
    const fit = all.filter((a) => this.names(a).some((n) => new RegExp(`(?<![\\p{L}\\p{N}_-])${escape(n)}(?![\\p{L}\\p{N}_'’-])`, "iu").test(name)));
    return fit.length === 1 ? fit[0] : undefined;
  }
  private byName(on: string[]): Map<string, string> { return new Map(on.flatMap((a) => this.names(a).map((n) => [n.toLowerCase(), a] as const))); }
  private names(agentId: string): string[] { return [agentId, this.o.nameOf?.(agentId)?.trim(), this.o.alsoNamed?.(agentId)?.trim()].filter((n): n is string => !!n); }
}

/** Safe to log: written here, never from what was read. */
class SourceError extends Error {}

export { load as loadSource };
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
  const method = s.method ?? "GET";
  if (method !== "GET" && method !== "POST") throw new SourceError("method is GET or POST");
  const token = s.tokenEnv ? process.env[s.tokenEnv] : undefined;
  if (s.tokenEnv && !token) throw new SourceError(`the environment variable ${s.tokenEnv} is not set`);
  // A redirect could carry the token somewhere else, so there are none.
  const r = await fetch(u, { method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) } });
  if (!r.ok) throw new SourceError(`answered ${r.status}`);
  let size = 0; const parts: Uint8Array[] = [];
  for await (const p of r.body as unknown as AsyncIterable<Uint8Array>) { if ((size += p.length) > MAX_BYTES) throw new SourceError("too big"); parts.push(p); }
  return Buffer.concat(parts).toString("utf8");
}
