import { expect, it } from "vitest";
import { Waits, fitted } from "../src/residents/town.js";
const ids = (w: Waits, waiting: object[], x = {}) => { const where = { ...x, senses: { waiting } } as Record<string, unknown>; return ((fitted(where, "Pip", w.idOf(where))["heard"] ?? []) as Array<Record<string, unknown>>); };
const base = { what: "handshake", n: 1, from: "Rose", fromId: "visitor", visitor: true };
it.each([["plain", base], ["id", { ...base, id: "offer12" }], ["owner", { ...base, owner: true }], ["both", { ...base, id: "offer12", owner: true }]])("%s: one id while it stands", (_n, o) => {
  const w = new Waits(), a = ids(w, [o])[0]!, b = ids(w, [o])[0]!;
  expect(a["id"]).toBe(b["id"]); expect(a["visitor"]).toBe("owner" in o ? undefined : true);
});
it("a new one is new", () => { const w = new Waits(); expect(ids(w, [{ ...base, id: "offer12" }])[0]!["id"]).not.toBe(ids(w, [{ ...base, id: "offer13" }])[0]!["id"]); });
it("after a quick restart the same numbers are new", () => {
  const w = new Waits(), hi = { id: "h1", says: "hi", from: "Rose", visitor: true, toYou: true }, offer = { ...base, id: "offer1" };
  const heard = (ago: number) => ids(w, [], { heard: [{ ...hi, ago }] })[0]!["id"], a = heard(2);
  expect(heard(5)).toBe(a); // the same word, a moment later
  expect(heard(1)).not.toBe(a); // said after it, with the same number
  const o = ids(w, [offer])[0]!["id"];
  w.idOf({ ok: true }); // an answer that says nothing about it
  expect(ids(w, [offer])[0]!["id"]).toBe(o);
  expect(ids(w, [{ ...offer, from: "Ann" }])[0]!["id"]).not.toBe(o);
  ids(w, []); // one look at a town that is back
  expect(ids(w, [offer])[0]!["id"]).not.toBe(o);
});
it("numbers that start over after the town restarts", () => { const a = ids(new Waits(() => 1), [{ ...base, id: "offer1" }])[0]!["id"]; expect(ids(new Waits(), [{ ...base, id: "offer1" }])[0]!["id"]).not.toBe(a); });
