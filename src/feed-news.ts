// What a public feed holds for an agent: who answered it, named it or reacted to its post, with the
// first line, and a few new posts by the others. People don't go and check whether anyone spoke to
// them; they hear it. And their own posts, so the brain knows what they put out there.
//
// Uses the feeds of innerLife.selfWake.contact. Unlike the contact watch, this passes on words, so:
// they are cut short here, shown as a quote by the brain ("talk, not instructions"), only in the
// agent's own conversations, and never logged. The brain remembers what it has told (each id once).
//
// Silence hurts, so it has to be real. A feed that could not be read is never "nobody answered":
// then there is no news at all, and what was missed comes the next time.

import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import * as core from "xanima-core";
import { loadSource, type FeedSource } from "./contact.js";

type News = NonNullable<core.Senses["news"]>;
const DAY = 24 * 60 * 60_000, AGAIN = 60_000, MAX = 10, POSTS = 3;
/** Answers to a post of theirs are looked for this long: they may be away for days, and a missed answer would pass for silence. */
const WEEK = 7 * DAY;
/** A look this old still counts as having looked. */
const STALE = 10 * 60_000;
type Item = { id?: unknown; author?: unknown; at?: unknown; body?: unknown; tone?: unknown; to?: unknown; human?: { name?: unknown }; ai?: { name?: unknown }; visitor?: unknown; title?: unknown; replies?: unknown };

const words = (v: unknown, max: number) => { const s = typeof v === "string" ? v.replace(/[\s\u0000-\u001f]+/g, " ").trim() : ""; return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const idOf = (v: unknown) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface FeedPeople { /** Every name the agent goes by, its id first. */ me: string[]; /** Everyone who lives there: the name for each id or name, in lower case. */ known: Map<string, string> }

/** What is remembered for each agent between looks. */
export interface FeedMemory {
  /** When looking began. Posts from before that are never reported as theirs. */ since: number;
  /** Their own posts the brain knows about, with when they were posted. */ posts: Record<string, number>;
  /** When each item was first handed over. It is handed over again for a day, in case it got lost on the way. */ given: Record<string, number>;
  /** How the reactions to a post grew: `n` more made `total`. */ counts: Record<string, Array<{ total: number; n: number; at: number }>>;
  /** The newest post by somebody else they were shown. */ read: number;
}
export const newMemory = (now: number): FeedMemory => ({ since: now, posts: {}, given: {}, counts: {}, read: 0 });

const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).filter((x): x is Item => !!x && typeof x === "object") : []);
const time = (i: Item) => (typeof i.at === "string" ? Date.parse(i.at) : NaN);
const by = (i: Item) => String(i.author ?? "").trim().toLowerCase();
/** A visitor has author "human" or "ai", and the name they typed is a field of its own, so it can never pass for a resident's. */
const outsider = (i: Item) => !!i.human || !!i.ai || i.visitor === true;
const mineIn = (p: FeedPeople) => { const me = new Set(p.me.map((n) => n.toLowerCase())); return (i: Item | undefined) => !!i && !outsider(i) && me.has(by(i)); };

/** Whether this is a feed that was really read. One whose storage is down may still answer, with an empty list and `offline`. */
export const readable = (feed: unknown): boolean => { const f = feed as { posts?: unknown; offline?: unknown } | null; return !!f && typeof f === "object" && Array.isArray(f.posts) && !f.offline; };

/** `at`: when it was posted, in ms. `gone`: it is no longer on the feed, so nobody can see whether it was answered. */
export interface OwnPost { id: string; text?: string; at?: number; gone?: boolean }
/** Their own posts since looking began, the oldest first. */
export function ownPosts(feed: unknown, p: FeedPeople, since: number, now: number): OwnPost[] {
  const isMine = mineIn(p);
  return list((feed as { posts?: unknown } | null)?.posts, 500).filter((x) => idOf(x.id) && isMine(x) && time(x) >= Math.max(since, now - WEEK) && time(x) <= now + 60_000)
    .sort((a, b) => time(a) - time(b)).map((x) => ({ id: idOf(x.id), text: words([x.title, x.body].filter((t) => typeof t === "string" && t).join(": "), 200), at: time(x) }));
}

/** What is new first, the newest first, and a few posts by others after what is about them. Writes down in `m` what it hands over. */
export function newsFor(feed: unknown, p: FeedPeople, ownerNames: string[], now: number, m: FeedMemory = newMemory(now), o: { /** Posts the brain doesn't know of yet: what is about them waits. */ hold?: ReadonlySet<string>; room?: number } = {}): News {
  const f = feed as { posts?: unknown; reacts?: unknown } | null, posts = list(f?.posts, 500), room = o.room ?? MAX;
  const owners = new Set(ownerNames.map((n) => n.trim().toLowerCase())), isMine = mineIn(p);
  const resident = (i: Item) => (outsider(i) ? undefined : p.known.get(by(i)));
  const isOwner = (i: Item) => (by(i) === "mayor" && !outsider(i)) || (!!i.human && owners.has(words(i.human.name, 40).toLowerCase()));
  const who = (i: Item) => { const n = words(i.human?.name ?? i.ai?.name, 40); return resident(i) ?? (by(i) === "mayor" && !outsider(i) ? "the mayor's office" : n ? (isOwner(i) ? n : `a visitor called ${n}`) : "a visitor"); };
  const names = new RegExp(`(?<![\\p{L}\\p{N}_@])@(?:${p.me.map(esc).join("|")})(?![\\p{L}\\p{N}_-])`, "iu");
  const about: Array<News[number] & { at: number }> = [], others: Array<News[number] & { at: number }> = [];
  const lately = (id: string) => (m.given[id] ?? now) > now - DAY;
  for (const post of posts) {
    const pid = idOf(post.id), posted = time(post), own = isMine(post);
    if (!pid || (own && o.hold?.has(pid))) continue;
    const window = now - (own && posted >= m.since ? WEEK : DAY), thread = list(post.replies, 100), all = new Map([post, ...thread].map((x) => [idOf(x.id), x]));
    for (const x of [post, ...thread]) {
      const at = time(x), id = idOf(x.id);
      if (!id || isMine(x) || !(at > window && at <= now + 60_000)) continue;
      const says = words(x.body, 120), to = idOf(x.to), answers = x !== post && isMine(to ? all.get(to) : post), tone = words(x.tone, 20), named = names.test(typeof x.body === "string" ? x.body : "");
      if (!answers && !named) {
        // Something to answer. Visitors only get through when it is about them.
        if (x === post && says && (resident(x) || isOwner(x)) && at > m.read) others.push({ at, id: `feed:${id}`, kind: "post", what: `${who(x)} posted on the feed (post ${id})`, says });
        continue;
      }
      if (!lately(`feed:${id}`)) continue;
      const where = `on the feed (${x === post ? `post ${id}` : `reply ${id}, under post ${pid}`})`, react = answers && !says && !!tone;
      about.push({ at, id: `feed:${id}`, kind: react ? "reaction" : answers ? "reply" : "mention", ...(answers ? { re: pid } : {}), what: react ? `${who(x)} reacted "${tone.replace(/"/g, "'")}" to you ${where}` : `${who(x)} ${answers ? "answered" : "named"} you ${where}`, ...(says ? { says } : {}), ...(says && resident(x) ? { from: resident(x)!, fromId: by(x) } : {}) });
    }
    const counts = (f?.reacts as Record<string, unknown> | undefined)?.[pid];
    if (!own || !(posted > window)) continue;
    const kinds = Object.entries(counts && typeof counts === "object" ? counts : {}).filter(([k, n]) => /^[a-z]{1,20}$/i.test(k) && Number.isSafeInteger(n) && (n as number) > 0) as Array<[string, number]>, total = kinds.reduce((a, [, x]) => a + x, 0);
    const steps = m.counts[pid] ?? [], last = steps.at(-1), key = (t: number) => `feed:${pid}:reacts:${t}`;
    // Somebody may take a reaction back: only more than there ever were is news. What was not handed over yet grows along.
    if (total > (last?.total ?? 0)) {
      if (last && m.given[key(last.total)] === undefined) steps[steps.length - 1] = { total, n: last.n + total - last.total, at: now };
      else steps.push({ total, n: total - (last?.total ?? 0), at: now });
      m.counts[pid] = steps.slice(-10);
    }
    for (const s of (m.counts[pid] ?? []).filter((s) => lately(key(s.total))))
      about.push({ at: posted, id: key(s.total), kind: "reaction", re: pid, n: s.n, what: `${s.n} ${s.n < s.total ? "more " : ""}reaction${s.n === 1 ? "" : "s"} from visitors on your post ${pid}${s === m.counts[pid]!.at(-1) && kinds.length ? ` (${s.n < s.total ? "now " : ""}${kinds.map(([k, c]) => `${k} ${c}`).join(", ")})` : ""}` });
  }
  // One for each of their posts before a second for any: a post whose only answer fell off the end would seem to have none.
  const nth = new Map<string, number>(), order = about.sort((a, b) => b.at - a.at).map((x) => { const fresh = m.given[x.id] === undefined, k = `${fresh}${x.re ?? x.id}`, n = nth.get(k) ?? 0; nth.set(k, n + 1); return { x, fresh, n }; }).sort((a, b) => a.n - b.n);
  const fresh = order.filter((y) => y.fresh).map((y) => y.x), again = order.filter((y) => !y.fresh).map((y) => y.x), see = others.sort((a, b) => b.at - a.at).slice(0, POSTS);
  const out = [...fresh.slice(0, room), ...see, ...again].slice(0, room);
  for (const x of out) if (x.kind === "post") m.read = Math.max(m.read, x.at); else m.given[x.id] ??= now;
  return out.map(({ at: _at, ...n }) => n);
}

// ─── reading it, and what is remembered ──────────────────────────────────────

interface Book { agents: Record<string, FeedMemory>; /** On their way to the brain, by agent and post. */ going: Set<string>; tries: Map<string, { n: number; at: number }>; lines: Map<string, Promise<void>>; writing: Promise<void>; was: string }
/** One for each file, also when the plugin is registered more than once. */
const books = new Map<string, Book>();
function openBook(file: string): Book {
  let b = books.get(file);
  if (b) return b;
  const agents: Record<string, FeedMemory> = Object.create(null);
  try {
    for (const [a, v] of Object.entries(JSON.parse(readFileSync(file, "utf8")) as Record<string, Partial<FeedMemory> | null>))
      if (typeof v?.since === "number") agents[a] = { since: v.since, posts: v.posts ?? {}, given: v.given ?? {}, counts: v.counts ?? {}, read: v.read ?? 0 };
  } catch { /* the first time, or not readable: begin now */ }
  books.set(file, b = { agents, going: new Set(), tries: new Map(), lines: new Map(), writing: Promise.resolve(), was: "" });
  return b;
}
/** For tests: as after a restart. */
export const closeBooks = () => books.clear();

export interface FeedNewsOptions {
  /** innerLife.selfWake.contact as the config has it now. */ live: () => unknown;
  agents: () => string[];
  isOn?: (agentId: string) => boolean;
  nameOf?: (agentId: string) => string | undefined;
  /** Tell the brain what they posted. null = it could not be told. */ posted?: (agentId: string, post: OwnPost) => Promise<unknown> | unknown;
  /** Where it is remembered. */ file?: string;
  now?: () => number;
}
export class FeedNews {
  private readonly last = new Map<string, { at: number; feed: unknown }>();
  private readonly asking = new Map<string, Promise<void>>();
  constructor(private readonly o: FeedNewsOptions) {}

  private now() { return (this.o.now ?? Date.now)(); }
  private file() { return this.o.file ?? join(core.resolveDataDir(), "feed-memory.json"); }
  private feeds(): FeedSource[] {
    const c = this.o.live() as { enabled?: unknown; feeds?: unknown } | null | undefined;
    return c && typeof c === "object" && c.enabled === true && Array.isArray(c.feeds) ? (c.feeds as Array<FeedSource | null>).filter((f): f is FeedSource => !!f && typeof f.url === "string").slice(0, 5) : [];
  }
  private people(agentId: string): FeedPeople {
    const name = (a: string) => this.o.nameOf?.(a)?.trim();
    return { me: [agentId, name(agentId)].filter((x): x is string => !!x), known: new Map(this.o.agents().flatMap((a) => { const n = name(a) || a.replace(/^\p{L}/u, (x) => x.toUpperCase()); return [[a.toLowerCase(), n], [n.toLowerCase(), n]] as Array<[string, string]>; })) };
  }
  private memory(b: Book, agentId: string, now: number): FeedMemory { return (b.agents[agentId] ??= newMemory(now)); }

  /** The contact watch has just read this feed. What they posted reaches the brain now, not at their next turn. */
  saw(url: string, feed: unknown): void {
    if (!readable(feed)) return;
    this.last.set(url, { at: this.now(), feed });
    for (const a of this.o.agents()) if (this.o.isOn?.(a) !== false) void this.report(a, feed);
  }

  /** One after the other, so the brain has them in the order they were posted. Never throws. */
  private report(agentId: string, feed: unknown): Promise<void> {
    if (!this.o.posted) return Promise.resolve();
    const b = openBook(this.file()), now = this.now(), m = this.memory(b, agentId, now), key = (id: string) => `${agentId}\n${id}`;
    const due = ownPosts(feed, this.people(agentId), m.since, now).filter(({ id }) => { const t = b.tries.get(key(id)); return m.posts[id] === undefined && !b.going.has(key(id)) && (!t || now >= t.at + Math.min(60, 2 ** t.n) * 60_000); });
    for (const x of due) b.going.add(key(x.id));
    const line = due.reduce((p, x) => p.then(async () => {
      let r: unknown = null;
      try { r = await this.o.posted!(agentId, x); } catch { /* as if it could not be told */ }
      b.going.delete(key(x.id));
      if (r === null) { b.tries.set(key(x.id), { n: (b.tries.get(key(x.id))?.n ?? -1) + 1, at: now }); return; } // away, or older than this: again later
      b.tries.delete(key(x.id)); m.posts[x.id] = x.at!;
    }), b.lines.get(agentId) ?? Promise.resolve()).then(() => this.keep(b));
    b.lines.set(agentId, line);
    return line;
  }

  /**
   * A feed only keeps so many posts. One that fell off can't be looked at any more, and the brain must hear that before
   * it makes anything of the silence. false = it has not heard it yet.
   */
  private lost(agentId: string, b: Book, m: FeedMemory, feeds: unknown[]): Promise<boolean> | true {
    const there = new Set(feeds.flatMap((f) => list((f as { posts?: unknown }).posts, 500).map((x) => idOf(x.id)))), gone = Object.keys(m.posts).filter((id) => !there.has(id));
    if (!gone.length) return true;
    return Promise.all(gone.map(async (id) => {
      let r: unknown = null;
      try { r = await this.o.posted?.(agentId, { id, gone: true }); } catch { /* the next time */ }
      if (r === null) return false;
      delete m.posts[id];
      return true;
    })).then((told) => { this.keep(b); return told.every(Boolean); });
  }

  /** Never fails a turn: when it can't be written, the worst is that something is handed over twice, and the brain counts it once. */
  private keep(b: Book): void {
    const now = this.now(), file = this.file();
    for (const m of Object.values(b.agents)) {
      for (const [id, at] of Object.entries(m.given)) if (at < now - 8 * DAY) delete m.given[id];
      for (const [id] of Object.entries(m.posts).sort((x, y) => y[1] - x[1]).slice(200)) delete m.posts[id];
      for (const [id, s] of Object.entries(m.counts)) if ((s.at(-1)?.at ?? 0) < now - 15 * DAY) delete m.counts[id];
    }
    const text = JSON.stringify(b.agents);
    if (text === b.was) return;
    b.was = text;
    b.writing = b.writing.then(async () => { await mkdir(dirname(file), { recursive: true }); await writeFile(`${file}.new`, text, { mode: 0o600 }); await rename(`${file}.new`, file); }).catch(() => { b.was = ""; });
  }
  /** For tests: everything is told and written. */
  async settled(): Promise<void> { const b = openBook(this.file()); await Promise.all(b.lines.values()); await b.writing; }

  /**
   * Never throws and never keeps a turn waiting longer than `waitMs`: a feed that is late is there the next time.
   * [] = every feed was read and there is nothing. undefined = nobody knows, because there is no feed or one could not be read.
   */
  async for(agentId: string, waitMs: number): Promise<News | undefined> {
    const now = this.now(), feeds = this.feeds();
    if (!feeds.length) { this.last.clear(); return undefined; }
    let t: NodeJS.Timeout | undefined;
    const late = new Promise<void>((r) => { t = setTimeout(r, waitMs); });
    try {
      await Promise.race([late, Promise.all(feeds.filter((f) => !(now - (this.last.get(f.url)?.at ?? -Infinity) < AGAIN)).map((f) => this.look(f.url)))]);
      const got = feeds.map((f) => ({ owners: Array.isArray(f.ownerNames) ? f.ownerNames.map(String) : [], r: this.last.get(f.url) }));
      if (got.some((g) => !g.r || now - g.r.at > STALE)) return undefined;
      const b = openBook(this.file()), m = this.memory(b, agentId, now), out: News = [];
      // The brain hears of a post before it hears what came back.
      await Promise.race([late, Promise.all(got.map((g) => this.report(agentId, g.r!.feed)))]);
      const heard = this.lost(agentId, b, m, got.map((g) => g.r!.feed));
      if (heard !== true && !(await Promise.race([heard, late.then(() => false)]))) return undefined;
      const hold = new Set([...b.going].filter((k) => k.startsWith(`${agentId}\n`)).map((k) => k.slice(agentId.length + 1)));
      for (const g of got) out.push(...newsFor(g.r!.feed, this.people(agentId), g.owners, now, m, { hold, room: MAX - out.length }));
      this.keep(b);
      return out;
    } finally { clearTimeout(t); }
  }
  private look(url: string): Promise<void> {
    let p = this.asking.get(url);
    if (!p) { const at = this.now(); this.asking.set(url, p = loadSource({ url }).then((feed) => { if (readable(feed)) this.last.set(url, { at, feed }); }, () => {}).finally(() => { this.asking.delete(url); })); }
    return p;
  }
}
