// Who answered or named an agent on a public feed: a pretend feed shaped like the real one.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, test } from "vitest";
import { FeedNews, newsFor } from "../src/feed-news.js";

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
    { id: "feed:p2", what: "Wren named you on the feed (post p2)", says: "Has anyone seen @Moss today?", from: "Wren", fromId: "labwren" },
    { id: "feed:r4", what: "Wren answered you on the feed (reply r4, under post p1)", says: "Did you, though?", from: "Wren", fromId: "labwren" },
    { id: "feed:r1", what: "Gano answered you on the feed (reply r1, under post p1)", says: "Nice lamp. Who paid?", from: "Gano", fromId: "labgano" },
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

let server: Server | null = null;
afterEach(async () => { server?.closeAllConnections(); await new Promise((r) => (server ? server.close(r) : r(0))); server = null; });
test("read once a minute for everyone together; a slow feed costs only its own lines, and is there the next time", async () => {
  let asked = 0, wait = 0, now = T;
  server = createServer((_q, r) => { asked++; setTimeout(() => r.end(JSON.stringify({ posts: [post("p1", "labwren", "@Moss and @Gano, tea?")] })), wait); });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const contact: Record<string, unknown> = { enabled: true, feeds: [{ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }] };
  const f = new FeedNews({ live: () => contact, agents: () => ["labmoss", "labgano", "labwren"], nameOf: (a) => known.get(a), now: () => now });
  const [a, b] = await Promise.all([f.for("labmoss", 2000), f.for("labgano", 2000)]);
  expect([a[0]!.id, b[0]!.id, asked]).toEqual(["feed:p1", "feed:p1", 1]);
  expect(await f.for("labwren", 2000)).toEqual([]); expect(asked).toBe(1);
  now += 61_000; wait = 400; contact["feeds"] = [...(contact["feeds"] as object[])];
  const g = new FeedNews({ live: () => contact, agents: () => ["labmoss"], nameOf: (x) => known.get(x), now: () => now }), t = Date.now();
  expect(await g.for("labmoss", 50)).toEqual([]); expect(Date.now() - t).toBeLessThan(350);
  await new Promise((r) => setTimeout(r, 600)); expect(await g.for("labmoss", 50)).toHaveLength(1);
  contact["enabled"] = false; expect(await g.for("labmoss", 50)).toEqual([]);
});
