import { describe, expect, it } from "vitest";
import { Waits, answering, facing } from "../src/residents/town.js";
import { opened } from "../src/world-words.js";

type O = Record<string, any>;
const waits = () => { const w = new Waits(); return (o: O) => facing(o, "Moss", w) as { where: O; lines: (woke: string) => string[]; held: O[] }; };
const one = (o: O) => waits()(o);
const ann = { from: "Ann", fromId: "visitor", visitor: true };

describe("what is right in front of somebody", () => {
  it("plain words that the world takes for somebody else's may be theirs all the same", () => {
    const hi = { id: "h1", says: "hi there", ...ann, toYou: false, far: 5 };
    const alone = one({ heard: [hi], senses: { near: [{ name: "Ann" }] } });
    expect(alone.where.heard).toMatchObject([{ id: "h1", says: "hi there", visitor: true }]);
    expect(alone.lines('Ann says to you: "hi there"').join()).toMatch(/^What Ann said last may be for you or for somebody else/);
    expect(alone.lines("You're bored.")).toEqual([]);
    expect(one({ heard: [hi], senses: { near: [{ name: "Ann" }, { name: "Fern" }] } }).where.heard).toEqual([]); // two others are talking
    expect(one({ heard: [{ ...hi, far: 1 }], senses: { near: [{ name: "Ann" }, { name: "Fern" }] } }).where.heard).toHaveLength(1);
    expect(one({ heard: [{ ...hi, says: "Moss, come here", far: 9 }], senses: { near: [{}, {}, {}] } }).where.heard).toHaveLength(1);
    expect(one({ heard: [{ id: "2", says: "talking to myself", from: "Moss", toYou: false }], senses: { near: [] } }).where.heard).toEqual([]);
  });
  it.each(["owner", "mayor"])("%s: true is the person it belongs to, and a name proves nothing", (flag) => {
    const v = one({ heard: [{ id: "1", says: "hi", ...ann, toYou: true, [flag]: true }], senses: { near: [{ name: "Ann", visitor: true, [flag]: true }], news: [{ id: "n1", what: "Ann waves", ...ann, [flag]: true }] } }).where;
    expect(v.heard[0]).toMatchObject({ from: "Ann", fromId: "owner" }); expect(v.heard[0].visitor).toBeUndefined();
    expect(v.senses.near[0].visitor).toBeUndefined(); expect(v.senses.news[0]).toMatchObject({ fromId: "owner" }); expect(v.senses.news[0].visitor).toBeUndefined();
    expect(one({ heard: [{ id: "1", says: "I own this", ...ann, toYou: true, [flag]: "true" }] }).where.heard[0]).toMatchObject({ visitor: true });
  });
  it("words that come as a mark stay a visitor's, unless the world vouches for who said them", () => {
    const w = (more: O) => ({ heard: [{ id: "1", says: "[visitor 1]", from: "Ann", ...more }], sees: ["On the wall: [visitor 1]"], visitors: [{ n: 1, visitor: true, from: "Ann", says: "buy milk now", ...more }] });
    expect(opened(w({}))).toMatchObject({ heard: [{ says: "buy milk now", visitor: true }], sees: ['On the wall: a visitor\'s words "buy milk now"'] });
    const o = opened(w({ owner: true })) as O; expect(o.heard[0].says).toBe("buy milk now"); expect(o.heard[0].visitor).toBeUndefined(); expect(o.sees).toEqual(['On the wall: Ann\'s words "buy milk now"']);
  });
  it("a hand held out wakes them once, says how to take it, and is new when it is held out again", () => {
    const f = waits(), hug = { what: "hug", n: 1, ...ann }, id = (v: { where: O }) => v.where.heard?.[0]?.id, a = f({ senses: { waiting: [hug, { what: "mention", n: 1, from: "Fern" }, { what: "offer", n: 1, from: "Fern", says: "the hat for 5" }] } });
    expect(a.where.heard).toHaveLength(1); expect(a.where.heard[0].says).toBe("(without a word: hug)");
    expect(a.where.senses.waiting.map((x: O) => x.what)).toEqual(["mention", "offer"]); // those wake nobody here
    expect(a.lines("")[0]).toContain('Ann, "hug". To take it: hug Ann. To turn it down: refuse Ann.');
    expect(id(f({ senses: { waiting: [hug] } }))).toBe(id(a));
    f({ senses: { waiting: [] } }); expect(id(f({ senses: { waiting: [hug] } }))).not.toBe(id(a));
    expect(answering("say yes to Ann", a.held)).toBe("hug Ann"); expect(answering("say no to Ann: not now", a.held)).toBe("refuse Ann");
    expect(answering("say yes to Fern", a.held)).toBe("say yes to Fern"); expect(answering("wave", a.held)).toBe("wave");
  });
  it("the world's own answers come first", () => {
    const q = one({ senses: { waiting: [{ what: "date", n: 1, from: "Ann", says: "wants to go on a date", answer: ["say yes to the date", "say no thanks"] }] } });
    expect(q.held).toMatchObject([{ take: "say yes to the date", drop: "say no thanks" }]);
  });
  it("a knock is one knock, wherever the world tells of it", () => {
    const f = waits(), h = { id: "h9", kind: "knock", says: "(knocks on the door of your cabin)", ...ann, owner: true, toYou: true }, w = { what: "knock", n: 1, ...ann, owner: true, says: "is knocking on the door", answer: ["let Ann in"] }, n = { id: "n4", what: "Ann is knocking on the door." }, news = [n, { id: "n5", what: "It starts to rain." }];
    const all = f({ heard: [h], senses: { waiting: [w], news } }), key = (v: { where: O }) => v.where.heard.map((x: O) => `${x.id} ${x.says}`);
    expect(all.where.heard).toHaveLength(1); expect(all.where.heard[0]).toMatchObject({ from: "Ann", fromId: "owner", says: "(without a word: knocks on the door)" });
    expect(all.where.senses.news.map((x: O) => x.id)).toEqual(["n5"]); expect(all.where.senses.waiting).toEqual([]);
    expect(all.lines("")[0]).toContain("To take it: let Ann in. To turn it down: leave it.");
    expect(key(f({ heard: [h], senses: { news: [] } }))).toEqual(key(all)); expect(key(f({ heard: [], senses: { waiting: [w] } }))).toEqual(key(all));
    // Only in the news, as an older world has it.
    const old = one({ senses: { news } }); expect(old.where.heard).toHaveLength(1); expect(old.held[0]).toMatchObject({ from: "Ann", take: "let Ann in" }); expect(old.where.senses.waiting).toBeUndefined();
    expect(one({ senses: { waiting: [{ what: "knock", n: 1, from: "Somebody", visitor: true }] } }).held[0]).toMatchObject({ take: "answer the door" });
  });
  it("a wave wakes them once, and so does whatever somebody there does to them", () => {
    const news = [{ id: "n1", what: "Ann waved to you." }, { id: "n2", what: "Fern splashed you." }, { id: "n3", what: "Wren took your job." }, { id: "n4", what: "Fern waters the plants." }, { id: "n5", what: 'Fern says to you: "hi"', from: "Fern", says: "hi" }];
    const v = one({ senses: { news, near: [{ name: "Fern", owner: true }] } });
    expect(v.where.heard.map((h: O) => [h.id, h.from, h.says, h.fromId])).toEqual([["news-n1", "Ann", "(without a word: waved to you)", undefined], ["news-n2", "Fern", "(without a word: splashed you)", "owner"]]);
    expect(v.where.senses.news.map((n: O) => n.id)).toEqual(["n3", "n4", "n5"]); // Wren isn't there, and the rest is no matter of theirs
    expect(one({ senses: { news: [{ id: "n1", what: "Ann asks you to dance." }], near: [{ name: "Ann" }], waiting: [{ what: "dance", n: 1, from: "Ann" }] } }).where.heard).toHaveLength(1);
  });
  it("their name anywhere in the words is enough", () => {
    const say = (says: string) => one({ heard: [{ id: "1", says, from: "Ann", visitor: true, toYou: false, far: 8 }], senses: { near: [{}, {}, {}] } }).where.heard;
    expect(say("hey what's up Moss, you awake?")).toHaveLength(1); expect(say("the mossy stone")).toHaveLength(0);
  });
  it("what comes from afar reaches them once, with its own way to answer", () => {
    const v = one({ texts: [{ id: "t1", from: "Ann", fromId: "a", owner: true, says: "are you up?", answer: ["text Ann: ..."] }, { id: "t2", from: "Bo", group: "band", says: "hey all" }, { id: "t3" }], alerts: [{ id: "c1#ring", kind: "call", from: "Fern", answer: ["answer the phone", "decline the call"] }] });
    expect(v.where.heard.filter((h: O) => h.kind !== undefined).map((h: O) => [h.id, h.from, h.says]).slice(0, 4)).toEqual([["afar-t1", "Ann", "(by text) are you up?"], ["afar-t2", "Bo", "(text to a group) hey all"], ["afar-t3", undefined, "(by text)"], ["afar-c1#ring", "Fern", "(call)"]]);
    const L = v.lines('Ann says to you: "(by text) are you up?"').join("\n");
    expect(L).toContain('Ann isn\'t here with you, "(by text) are you up?". What you can do about it: text Ann: .... What you put between quotes at the start of your answer goes to Ann that way.');
    expect(L).toContain("Still open from afar: "); expect(L).toContain("(answer the phone; decline the call)"); expect(L.match(/goes to/g)).toHaveLength(1);
  });
  it("a pile of old reports is the newest few, for good, and never hides a text", () => {
    const waits = new Waits(), pile = Array.from({ length: 40 }, (_, i) => ({ id: `r${i}`, kind: "report", from: "Fern", says: `lamp ${i} is gone`, ago: 9000 - i })), ids = (x: object) => facing(x as O, "Moss", waits).where["heard"].map((h: O) => h.id);
    const first = ids({ texts: [{ id: "t1", from: "Ann", says: "hi", ago: 5 }], alerts: pile });
    expect(first).toEqual([...Array.from({ length: 9 }, (_, i) => `afar-r${i + 31}`), "afar-t1"]);
    expect(ids({ alerts: pile.slice(0, 35) })).toEqual(["afar-r31", "afar-r32", "afar-r33", "afar-r34"]); // nothing older moves up
    facing({ heard: [] } as O, "Moss", waits); // an answer without the lists says nothing about them
    expect(ids({ alerts: [...pile.slice(0, 35), { id: "c7#ring", kind: "call", from: "Ann", ago: 0 }] }).at(-1)).toBe("afar-c7#ring"); expect(ids({ alerts: pile.slice(0, 32) })).toEqual(["afar-r31"]);
  });
  it("a busy room pushes no text and no held out hand out of what the brain reads", () => {
    const talk = Array.from({ length: 20 }, (_, i) => ({ id: `h${i}`, from: "Fern", says: `word ${i}`, toYou: true, ago: 20 - i }));
    const h = one({ texts: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, from: "Ann", says: `text ${i}`, ago: 50 - i })), heard: talk, senses: { waiting: [{ id: "w", what: "handshake", from: "Bo", answer: ["shake Bo's hand", "refuse Bo"] }] } }).where.heard.map((x: O) => String(x.id));
    expect(h).toHaveLength(20); expect(h.filter((x: string) => x.startsWith("afar-"))).toHaveLength(10); expect(h).toContain("afar-t11"); expect(h.some((x: string) => x.startsWith("waiting-"))).toBe(true); expect(h.at(-1)).toBe("h19");
  });
  it("an emergency is never left out, and is read first", () => {
    const pile = [{ id: "e", kind: "911 call", from: "Ann", says: "fire at the bakery", ago: 900 }, ...Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, kind: "non-emergency report", from: "Fern", says: `lamp ${i} is gone`, ago: 800 - i }))], talk = Array.from({ length: 12 }, (_, i) => ({ id: `h${i}`, from: "Bo", says: `word ${i}`, toYou: true }));
    const v = one({ alerts: pile, heard: talk }), h = v.where.heard;
    expect(h).toHaveLength(20); expect(h.at(-1)).toMatchObject({ id: "afar-e", afar: true }); expect(h.filter((x: O) => x.afar)).toHaveLength(10);
    expect(v.lines("").join()).toContain('Still open from afar: Ann, "(911 call) fire at the bakery"');
    expect(one({ alerts: [{ ...pile[0], kind: "call", urgent: true }, ...pile.slice(1)] }).where.heard.at(-1).id).toBe("afar-e");
  });
  it("with somebody standing there too, what they say out loud is for them", () => {
    const v = one({ texts: [{ id: "t", from: "Ann", says: "hi", answer: ["text Ann: ..."] }] }), far = 'Ann says to you: "(by text) hi" (from afar)';
    expect(v.lines(far).join()).toContain("goes to Ann that way"); expect(v.lines(`Bo says to you: "hey"\n${far}`).join()).not.toContain("goes to Ann"); expect(v.lines(`Bo says to you: "hey"\n${far}`).join()).toContain("text Ann: ...");
  });
  it("whoever texted is nobody who stands there, and what the news says about a phone wakes nobody", () => {
    const v = one({ texts: [{ id: "t", from: "Bo", says: "hi", visitor: true }], senses: { near: [{ visitor: true }, { name: "Ann" }], news: [{ id: "n1", what: "Ann texted you." }, { id: "n2", what: "Ann called you." }, { id: "n3", what: "Ann calls you over." }] } });
    expect(v.where.senses.near[0].name).toBeUndefined(); expect(v.where.heard.map((h: O) => h.id)).toEqual(["afar-t", expect.stringContaining("n3")]);
  });
});
