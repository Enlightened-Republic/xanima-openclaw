import { expect, it } from "vitest";
import { Waits, fitted } from "../src/residents/town.js";
const ids = (w: Waits, waiting: object[], x = {}) => { const where = { ...x, senses: { waiting } } as Record<string, unknown>; return ((fitted(where, "Pip", w.idOf(where))["heard"] ?? []) as Array<Record<string, unknown>>); };
const base = { what: "handshake", n: 1, from: "Rose", fromId: "visitor", visitor: true };
it.each([["plain", base], ["id", { ...base, id: "offer12" }], ["owner", { ...base, owner: true }], ["both", { ...base, id: "offer12", owner: true }]])("%s: one id while it stands", (_n, o) => {
  const w = new Waits(), a = ids(w, [o])[0]!, b = ids(w, [o])[0]!;
  expect(a["id"]).toBe(b["id"]); expect(a["visitor"]).toBe("owner" in o ? undefined : true);
});
it("a new one is new", () => { const w = new Waits(); expect(ids(w, [{ ...base, id: "offer12" }])[0]!["id"]).not.toBe(ids(w, [{ ...base, id: "offer13" }])[0]!["id"]); });
it("the same words and numbers after a restart of the town are new, a gap of a moment isn't", () => {
  let t = 1e12; const w = new Waits(() => t), h = { heard: [{ id: "1", says: "hi", from: "Rose", visitor: true, toYou: true }] };
  const id = () => ids(w, [], h)[0]!["id"]; const a = id(); t += 3000; expect(id()).toBe(a);
  t += 3000; ids(w, []); t += 3000; expect(id()).toBe(a);
  t += 200_000; ids(w, []); t += 3000; expect(id()).not.toBe(a);
  expect(ids(w, [], { heard: [{ ...h.heard[0], says: "bye" }] })[0]!["id"]).not.toBe(id());
});
it("numbers that start over after the town restarts", () => { const a = ids(new Waits(() => 1), [{ ...base, id: "offer1" }])[0]!["id"]; expect(ids(new Waits(), [{ ...base, id: "offer1" }])[0]!["id"]).not.toBe(a); });
