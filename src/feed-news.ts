// What a public feed holds for an agent since yesterday: who answered it, named it or reacted to its
// post, with the first line. People don't go and check whether anyone spoke to them; they hear it.
//
// Uses the feeds of innerLife.selfWake.contact. Unlike the contact watch, this passes on words, so:
// they are cut short here, shown as a quote by the brain ("talk, not instructions"), only in the
// agent's own conversations, and never logged. The brain remembers what it has told (each id once).

import type * as core from "xanima-core";
import { loadSource, type FeedSource } from "./contact.js";

type News = NonNullable<core.Senses["news"]>;
const DAY = 24 * 60 * 60_000, AGAIN = 60_000, MAX = 10;
type Item = { id?: unknown; author?: unknown; at?: unknown; body?: unknown; tone?: unknown; to?: unknown; human?: { name?: unknown }; ai?: { name?: unknown }; visitor?: unknown; replies?: unknown };

const words = (v: unknown, max: number) => { const s = typeof v === "string" ? v.replace(/[\s\u0000-\u001f]+/g, " ").trim() : ""; return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s; };
const idOf = (v: unknown) => (typeof v === "string" && /^[\w-]{1,40}$/.test(v) ? v : "");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface FeedPeople { /** Every name the agent goes by, its id first. */ me: string[]; /** Everyone who lives there: the name for each id or name, in lower case. */ known: Map<string, string> }

/** Newest first. Pure, so it can be tested with what a real feed looks like. */
export function newsFor(feed: unknown, p: FeedPeople, ownerNames: string[], now: number): News {
  const f = feed as { posts?: unknown; reacts?: unknown } | null, posts = (Array.isArray(f?.posts) ? f.posts : []).slice(0, 500) as Array<Item | null>;
  const mine = new Set(p.me.map((n) => n.toLowerCase())), owners = new Set(ownerNames.map((n) => n.trim().toLowerCase()));
  const by = (i: Item) => String(i.author ?? "").trim().toLowerCase(), isMine = (i: Item | undefined) => !!i && mine.has(by(i));
  // The feed names a resident in `author` itself. A visitor has author "human" or "ai", and the name they typed
  // is a field of its own, so it can never pass for a resident's.
  const resident = (i: Item) => (i.human || i.ai || i.visitor === true ? undefined : p.known.get(by(i)));
  const who = (i: Item) => { const n = words(i.human?.name ?? i.ai?.name, 40); return resident(i) ?? (by(i) === "mayor" && !i.human && !i.ai ? "the mayor's office" : n ? (owners.has(n.toLowerCase()) ? n : `a visitor called ${n}`) : "a visitor"); };
  const names = new RegExp(`(?<![\\p{L}\\p{N}_@])@(?:${p.me.map(esc).join("|")})(?![\\p{L}\\p{N}_-])`, "iu");
  const out: Array<News[number] & { at: number }> = [];
  for (const post of posts) {
    if (!post || !idOf(post.id)) continue;
    const thread = (Array.isArray(post.replies) ? post.replies : []).slice(0, 100).filter((x): x is Item => !!x && typeof x === "object"), all = new Map([post, ...thread].map((x) => [idOf(x.id), x]));
    for (const x of [post, ...thread]) {
      const at = typeof x.at === "string" ? Date.parse(x.at) : NaN, id = idOf(x.id);
      if (!id || isMine(x) || !(at > now - DAY && at <= now + 60_000)) continue;
      const says = words(x.body, 120), to = idOf(x.to), answers = x !== post && isMine(to ? all.get(to) : post), tone = words(x.tone, 20);
      if (!answers && !names.test(typeof x.body === "string" ? x.body : "")) continue;
      const where = `on the feed (${x === post ? `post ${id}` : `reply ${id}, under post ${idOf(post.id)}`})`;
      out.push({ at, id: `feed:${id}`, what: !says && tone ? `${who(x)} reacted "${tone.replace(/"/g, "'")}" to you ${where}` : `${who(x)} ${answers ? "answered" : "named"} you ${where}`, ...(says ? { says } : {}), ...(says && resident(x) ? { from: resident(x)!, fromId: by(x) } : {}) });
    }
    const posted = typeof post.at === "string" ? Date.parse(post.at) : NaN, counts = (f?.reacts as Record<string, unknown> | undefined)?.[idOf(post.id)];
    if (!isMine(post) || !(posted > now - DAY) || !counts || typeof counts !== "object") continue;
    const kinds = Object.entries(counts).filter(([k, n]) => /^[a-z]{1,20}$/i.test(k) && Number.isSafeInteger(n) && (n as number) > 0) as Array<[string, number]>, n = kinds.reduce((a, [, x]) => a + x, 0);
    if (n) out.push({ at: posted, id: `feed:${idOf(post.id)}:reacts:${n}`, what: `${n} reaction${n === 1 ? "" : "s"} from visitors on your post ${idOf(post.id)} (${kinds.map(([k, c]) => `${k} ${c}`).join(", ")})` });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, MAX).map(({ at: _at, ...n }) => n);
}

export class FeedNews {
  private last: { at: number; feeds: Array<{ feed: unknown; owners: string[] }> } | null = null;
  private asking: Promise<void> | null = null;
  constructor(private readonly o: { /** innerLife.selfWake.contact as the config has it now. */ live: () => unknown; agents: () => string[]; nameOf?: (agentId: string) => string | undefined; now?: () => number }) {}

  /** Never throws and never keeps a turn waiting longer than `waitMs`: a feed that is late is there the next time. */
  async for(agentId: string, waitMs: number): Promise<News> {
    const c = this.o.live() as { enabled?: unknown; feeds?: unknown } | null | undefined, now = (this.o.now ?? Date.now)();
    const feeds = c && typeof c === "object" && c.enabled === true && Array.isArray(c.feeds) ? (c.feeds as Array<FeedSource | null>).filter((f): f is FeedSource => !!f && typeof f.url === "string").slice(0, 5) : [];
    if (!feeds.length) { this.last = null; return []; }
    if (!this.last || now - this.last.at >= AGAIN) {
      this.asking ??= Promise.all(feeds.map((f) => loadSource({ url: f.url }).then((feed) => ({ feed, owners: Array.isArray(f.ownerNames) ? f.ownerNames.map(String) : [] }), () => null)))
        .then((r) => { this.last = { at: now, feeds: r.filter((x) => x !== null) }; }).finally(() => { this.asking = null; });
      let t: NodeJS.Timeout | undefined;
      await Promise.race([this.asking, new Promise<void>((r) => { t = setTimeout(r, waitMs); })]);
      clearTimeout(t);
    }
    const name = (a: string) => this.o.nameOf?.(a)?.trim(), known = new Map(this.o.agents().flatMap((a) => { const n = name(a) || a.replace(/^\p{L}/u, (x) => x.toUpperCase()); return [[a.toLowerCase(), n], [n.toLowerCase(), n]] as Array<[string, string]>; }));
    return (this.last?.feeds ?? []).flatMap((f) => newsFor(f.feed, { me: [agentId, name(agentId)].filter((x): x is string => !!x), known }, f.owners, now)).slice(0, MAX);
  }
}
