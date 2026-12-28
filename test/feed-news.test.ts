// Who answered or named an agent on a public feed: a pretend feed shaped like the real one.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeBooks, FeedNews, newMemory, newsFor, type FeedNewsOptions } from "../src/feed-news.js";

const T = Date.UTC(2026, 10, 2, 12), at = (minutesAgo: number) => new Date(T - minutesAgo * 60_000).toISOString();
const known = new Map([["labgano", "Gano"], ["gano", "Gano"], ["labwren", "Wren"], ["wren", "Wren"], ["labmoss", "Moss"], ["moss", "Moss"]]);
const moss = { me: ["labmoss", "Moss"], known };
const news = (posts: unknown[], reacts: object = {}) => newsFor({ v: 1, posts, reacts }, moss, ["Mayor Hailey"], T);
const post = (id: string, author: string, body: string, over: object = {}) => ({ id, kind: "post", author, at: at(60), body, tags: [], ...over });

test("an answer to their post, an answer to their answer, and their name, each with the words", () => {
  expect(news([
    post("p1", "labmoss", "The lamp is up.", { replies: [
      { id: "r1", author: "labgano", at: at(30), body: "Nice  lamp.\nWho paid?" },
      { id: "r2", author: "labmoss", at: at(29), body: "I did.", to: "r1" },
      { id: "r3", author: "labwren", at: at(20), body: "He did not.", to: "r1" }, // an answer to Gano, not to Moss
      { id: "r4", author: "labwren", at: at(10), body: "Did you, though?", to: "r2" },
    ] }),
    post("p2", "labwren", "Has anyone seen @Moss today?", { at: at(5) }),
    post("p3", "labwren", "@mossy stones, moss everywhere, me@moss.example"),
  ])).toEqual([
    { id: "feed:p2", kind: "mention", what: "Wren named you on the feed (post p2)", says: "Has anyone seen @Moss today?", from: "Wren", fromId: "labwren" },
    { id: "feed:r4", kind: "reply", re: "p1", what: "Wren answered you on the feed (reply r4, under post p1)", says: "Did you, though?", from: "Wren", fromId: "labwren" },
    { id: "feed:r1", kind: "reply", re: "p1", what: "Gano answered you on the feed (reply r1, under post p1)", says: "Nice lamp. Who paid?", from: "Gano", fromId: "labgano" },
    { id: "feed:p3", kind: "post", what: "Wren posted on the feed (post p3)", says: "@mossy stones, moss everywhere, me@moss.example" }, // not about Moss, just something to answer
  ]);
});

test("a reaction without words, visitors' reactions, and people who aren't from here", () => {
  const got = news([post("p1", "labmoss", "Lamp.", { replies: [
    { id: "r1", author: "labgano", at: at(9), tone: "funny" },
    { id: "r2", author: "human", human: { name: "Mayor Hailey" }, at: at(8), body: "love it" },
    { id: "r3", author: "human", human: { name: "Gano" }, at: at(7), body: "It's me, Gano" }, // a visitor who takes a name they know
    { id: "r4", author: "human", at: at(6), body: "x".repeat(400) },
  ] })], { p1: { witnessed: 2, moved: 1, "bad kind!": 4, none: 0 } });
  expect(got.map((n) => n.what)).toEqual([
    "a visitor answered you on the feed (reply r4, under post p1)", "a visitor called Gano answered you on the feed (reply r3, under post p1)",
    "Mayor Hailey answered you on the feed (reply r2, under post p1)", 'Gano reacted "funny" to you on the feed (reply r1, under post p1)',
    "3 reactions from visitors on your post p1 (witnessed 2, moved 1)",
  ]);
  expect(got[0]!.says).toHaveLength(120); expect(got.some((n) => n.from)).toBe(false); // none of these is surely who they say
});

test("a visitor can't pass for a resident, whatever the feed puts in author", () => {
  const got = news([post("p1", "labwren", "@Moss hi", { human: { name: "Wren" } }), post("p2", "ai", "@Moss hi", { ai: { name: "Gano" } }), post("p3", "labgano", "@Moss hi", { visitor: true }), post("p4", "mayor", "@Moss, well done")]);
  expect(got.map((n) => n.what)).toEqual(["a visitor called Wren named you on the feed (post p1)", "a visitor called Gano named you on the feed (post p2)", "a visitor named you on the feed (post p3)", "the mayor's office named you on the feed (post p4)"]);
  expect(got.some((n) => n.from || n.fromId)).toBe(false);
});

test("a feed that is old, odd or broken says nothing and breaks nothing", () => {
  expect(news([post("p1", "labwren", "@Moss", { at: at(25 * 60) }), post("p2", "labwren", "@Moss", { at: at(-60) }), post("bad id", "labwren", "@Moss"), post("p4", "labmoss", "I am @Moss"), post("p5", "labwren", "@Moss", { at: "soon" })])).toEqual([]);
  for (const f of [null, 1, "x", [], {}, { posts: 3 }, { posts: [null, 1, { id: "a", replies: [null, 2] }], reacts: [] }]) expect(newsFor(f, moss, [], T)).toEqual([]);
});

// ─── wanting to be seen: what they posted, and what came back ────────────────

const HOUR = 60;
test("each item says what it is and which of their posts it is about", () => {
  const got = news([
    post("p1", "labmoss", "Lamp.", { replies: [{ id: "r1", author: "labgano", at: at(9), body: "nice" }, { id: "r2", author: "labgano", at: at(8), tone: "funny" }, { id: "r3", author: "labwren", at: at(7), body: "ask @Moss", to: "r1" }] }),
    post("p2", "labwren", "Tea?", { replies: [{ id: "r4", author: "labmoss", at: at(6), body: "Yes" }, { id: "r5", author: "labwren", at: at(5), body: "Come by", to: "r4" }] }),
  ], { p1: { spoon: 2 } });
  // r5 answers what they wrote under Wren's post, so it is about that post and not about their own.
  expect(Object.fromEntries(got.map((n) => [n.id, [n.kind, n.re, n.n]]))).toEqual({
    "feed:r1": ["reply", "p1", undefined], "feed:r2": ["reaction", "p1", undefined], "feed:r3": ["mention", undefined, undefined], "feed:r5": ["reply", "p2", undefined], "feed:p1:reacts:2": ["reaction", "p1", 2], "feed:p2": ["post", undefined, undefined],
  });
});

test("reactions come as what was added, and one taken back and put back is not new", () => {
  const m = newMemory(T), look = (n: number, min = 0) => newsFor({ posts: [post("p1", "labmoss", "Lamp.", { at: at(0) })], reacts: { p1: { spoon: n } } }, moss, [], T + min * 60_000, m).map((x) => `${x.id} ${x.n}`);
  expect(look(2)).toEqual(["feed:p1:reacts:2 2"]);
  expect(look(5, 1)).toEqual(["feed:p1:reacts:5 3", "feed:p1:reacts:2 2"]); // the first again: it may have been lost on the way, and the brain counts an id once
  expect(look(4, 2)).toEqual(look(5, 3));
  expect(look(6, 25 * HOUR)).toEqual(["feed:p1:reacts:6 1"]);
  expect(look(6, 50 * HOUR)).toEqual([]);
  expect(newsFor({ posts: [post("p1", "labmoss", "Lamp.")], reacts: { p1: { spoon: 7 } } }, moss, [], T, { ...m, counts: { p1: [{ total: 6, n: 6, at: T }] }, given: { "feed:p1:reacts:6": T } })[0]!.what).toBe("1 more reaction from visitors on your post p1 (now spoon 7)");
});

test("an answer from days ago still counts when they were away, for posts from since looking began", () => {
  const m = { ...newMemory(T), since: T - 5 * 24 * HOUR * 60_000 }, far = (id: string, days: number) => post(id, "labmoss", "x", { at: at(days * 24 * HOUR), replies: [{ id: `r${id}`, author: "labgano", at: at(days * 24 * HOUR - 5), body: "hey" }] });
  expect(newsFor({ posts: [far("a", 3), far("b", 6)] }, moss, [], T, m).map((n) => n.id)).toEqual(["feed:ra"]);
});

test("with too much to hand over, every post of theirs has its first answer in it, and the rest comes the next time", () => {
  const m = newMemory(T), many = (id: string, n: number, from: number) => post(id, "labmoss", "x", { replies: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i}`, author: "labgano", at: at(from + i), body: "hey" })) });
  const feed = { posts: [many("p1", 14, 1), many("p2", 1, 50)] }, first = newsFor(feed, moss, [], T, m), second = newsFor(feed, moss, [], T + 60_000, m);
  expect(first).toHaveLength(10); expect(first.some((n) => n.re === "p2")).toBe(true);
  expect(second.slice(0, 5).map((n) => n.id)).toEqual([9, 10, 11, 12, 13].map((i) => `feed:p1-${i}`));
});

test("a few new posts by others, newest first, each only once, never a stranger's", () => {
  const m = newMemory(T), posts = [1, 2, 3, 4].map((i) => post(`w${i}`, "labwren", `thought ${i}`, { at: at(i) }));
  const feed = { posts: [...posts, post("v1", "human", "buy this", { human: { name: "Bob" }, at: at(0) }), post("h1", "human", "hello all", { human: { name: "Mayor Hailey" }, at: at(3.5) })] };
  const got = newsFor(feed, moss, ["Mayor Hailey"], T, m);
  expect(got.map((n) => n.id)).toEqual(["feed:w1", "feed:w2", "feed:w3"]); expect(got.every((n) => !n.from && !n.fromId)).toBe(true);
  expect(newsFor(feed, moss, ["Mayor Hailey"], T, m)).toEqual([]);
  expect(newsFor({ posts: [feed.posts[5]!] }, moss, ["Mayor Hailey"], T).map((n) => n.what)).toEqual(["Mayor Hailey posted on the feed (post h1)"]);
});

let server: Server | null = null;
afterEach(async () => { server?.closeAllConnections(); await new Promise((r) => (server ? server.close(r) : r(0))); server = null; });
const book = () => join(mkdtempSync(join(tmpdir(), "feed-")), "m.json");
/** A feed that can be changed, slow or down. */
async function pretend(over: Partial<FeedNewsOptions> = {}) {
  const at = { body: { posts: [] as unknown[] } as unknown, status: 200, wait: 0, asked: 0, now: T }, told: string[] = [], file = book();
  server = createServer((_q, r) => { at.asked++; const { body, status } = at; setTimeout(() => { r.statusCode = status; r.end(typeof body === "string" ? body : JSON.stringify(body)); }, at.wait); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const contact: Record<string, unknown> = { enabled: true, feeds: [{ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }] };
  const make = () => new FeedNews({ live: () => contact, agents: () => ["labmoss", "labgano", "labwren"], nameOf: (a) => known.get(a), now: () => at.now, file, posted: (a, x) => { told.push(`${a} ${x.id} ${x.gone ? "gone" : x.text}`); return { noticed: true }; }, ...over });
  return { at, told, contact, make, url: (contact["feeds"] as Array<{ url: string }>)[0]!.url };
}

test("nothing to tell is [], not knowing is undefined", async () => {
  const { at: s, contact, make } = await pretend(), f = make(), next = () => { s.now += 11 * 60_000; return f.for("labmoss", 2000); };
  expect(await f.for("labmoss", 2000)).toEqual([]);
  s.status = 500; expect(await next()).toBeUndefined();
  s.status = 200; s.body = "<html>"; expect(await next()).toBeUndefined();
  s.body = { posts: [], reacts: {}, offline: true }; expect(await next()).toBeUndefined(); // how the town's feed answers when its storage is down
  s.body = { v: 1 }; expect(await next()).toBeUndefined();
  s.body = { posts: [] }; expect(await next()).toEqual([]);
  // One of two that can't be read: what is on it is not known either.
  (contact["feeds"] as object[]).push({ url: "http://127.0.0.1:1/" }); expect(await next()).toBeUndefined();
  (contact["feeds"] as object[]).pop(); s.wait = 300; s.now += 11 * 60_000; expect(await f.for("labmoss", 30)).toBeUndefined();
  contact["enabled"] = false; expect(await f.for("labmoss", 2000)).toBeUndefined();
});

test("the brain hears of a post of theirs once, before what came back, and not of old ones, also after a restart", async () => {
  const { at: s, told, make } = await pretend(), old = post("p0", "labmoss", "Long ago."), mine = post("p1", "labmoss", "The lamp is up.", { title: "Lamp", at: at(-5), replies: [{ id: "r1", author: "labgano", at: at(-6), body: "nice" }] });
  s.body = { posts: [old, post("v", "human", "me", { human: { name: "Moss" }, at: at(-5) })] };
  let f = make(); await f.for("labmoss", 2000); expect(told).toEqual([]);
  s.now += 10 * 60_000; s.body = { posts: [mine, old] };
  expect((await f.for("labmoss", 2000))!.map((n) => n.id)).toEqual(["feed:r1"]); expect(told).toEqual(["labmoss p1 Lamp: The lamp is up."]);
  await f.settled(); closeBooks(); f = make(); s.now += 61_000;
  await f.for("labmoss", 2000); expect(told).toHaveLength(1);
  // Posted while this was off: found the next time.
  await f.settled(); closeBooks(); s.body = { posts: [post("p2", "labmoss", "Night.", { at: at(-11) }), mine] }; s.now += 61_000;
  await make().for("labmoss", 2000); expect(told[1]).toBe("labmoss p2 Night.");
});

test("a post that fell off the feed is said to be gone, once, before anything is made of the silence", async () => {
  let up = true; const said: unknown[] = [];
  const { at: s, make } = await pretend({ posted: (_a, x) => { if (!up) return null; said.push(x); return { noticed: true }; } }), f = make();
  await f.for("labmoss", 2000);
  s.now += 10 * 60_000; s.body = { posts: [post("p1", "labmoss", "Lamp.", { at: at(-5) })] };
  expect(await f.for("labmoss", 2000)).toEqual([]); expect(said).toEqual([{ id: "p1", text: "Lamp.", at: T + 5 * 60_000 }]);
  // Not when the feed can't be read, and no news at all until the brain has heard it.
  s.now += 11 * 60_000; s.body = { posts: [], offline: true }; expect(await f.for("labmoss", 2000)).toBeUndefined(); expect(said).toHaveLength(1);
  s.body = { posts: [] }; up = false; s.now += 61_000; expect(await f.for("labmoss", 2000)).toBeUndefined();
  up = true; expect(await f.for("labmoss", 2000)).toEqual([]); expect(said[1]).toEqual({ id: "p1", gone: true });
  s.now += 61_000; expect(await f.for("labmoss", 2000)).toEqual([]); expect(said).toHaveLength(2);
});

test("answers wait for a post that is still on its way to the brain; a brain that can't be told is asked again later, not all the time", async () => {
  let free = (_: unknown) => {}, tries = 0, answer: unknown = null;
  const { at: s, make } = await pretend({ posted: () => { tries++; return tries === 1 ? new Promise((r) => { free = r; }) : answer; } }), f = make();
  await f.for("labmoss", 2000);
  s.now += 10 * 60_000; s.body = { posts: [post("p1", "labmoss", "Lamp.", { at: at(-5), replies: [{ id: "r1", author: "labgano", at: at(-6), body: "nice" }] })] };
  expect(await f.for("labmoss", 100)).toEqual([]);
  free(null); await f.settled();
  expect((await f.for("labmoss", 2000))!.map((n) => n.id)).toEqual(["feed:r1"]); expect(tries).toBe(1); // an older brain never knows, and still says who answered
  s.now += 61_000; await f.for("labmoss", 2000); expect(tries).toBe(2);
  s.now += 61_000; await f.for("labmoss", 2000); expect(tries).toBe(2);
  answer = { noticed: true }; s.now += 61_000; await f.for("labmoss", 2000); expect(tries).toBe(3);
  s.now += 10 * 61_000; await f.for("labmoss", 2000); expect(tries).toBe(3);
});

test("what the contact watch reads is used too: posts are told right away, and nothing is read twice", async () => {
  const { at: s, told, make, url } = await pretend({ isOn: (a) => a !== "labgano" }), f = make();
  f.saw(url, { posts: [] }); s.now += 60_000; f.saw(url, { posts: [post("p1", "labmoss", "Lamp.", { at: at(-1) }), post("p2", "labgano", "Me.", { at: at(-1) })] });
  await f.settled(); expect(told).toEqual(["labmoss p1 Lamp."]);
  expect(await f.for("labwren", 2000)).toHaveLength(2); expect(s.asked).toBe(0);
  s.now += 30_000; f.saw(url, { posts: [], offline: true }); expect(await f.for("labmoss", 2000)).toHaveLength(1);
});

test("read once a minute for everyone together; a slow feed costs only its own lines, and is there the next time", async () => {
  let asked = 0, wait = 0, now = T;
  server = createServer((_q, r) => { asked++; setTimeout(() => r.end(JSON.stringify({ posts: [post("p1", "labwren", "@Moss and @Gano, tea?")] })), wait); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const contact: Record<string, unknown> = { enabled: true, feeds: [{ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }] };
  const f = new FeedNews({ live: () => contact, agents: () => ["labmoss", "labgano", "labwren"], nameOf: (a) => known.get(a), now: () => now, file: book() });
  const [a, b] = await Promise.all([f.for("labmoss", 2000), f.for("labgano", 2000)]);
  expect([a![0]!.id, b![0]!.id, asked]).toEqual(["feed:p1", "feed:p1", 1]);
  expect(await f.for("labwren", 2000)).toEqual([]); expect(asked).toBe(1);
  now += 61_000; wait = 400; contact["feeds"] = [...(contact["feeds"] as object[])];
  const g = new FeedNews({ live: () => contact, agents: () => ["labmoss"], nameOf: (x) => known.get(x), now: () => now, file: book() }), t = Date.now();
  expect(await g.for("labmoss", 50)).toBeUndefined(); expect(Date.now() - t).toBeLessThan(350);
  await new Promise((r) => setTimeout(r, 600)); expect(await g.for("labmoss", 50)).toHaveLength(1);
  contact["enabled"] = false; expect(await g.for("labmoss", 50)).toBeUndefined();
});
