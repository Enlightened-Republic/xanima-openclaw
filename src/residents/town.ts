// What a town says about somebody who lives and works there, made to fit what wakes them and what they know.
//
// In `where`, beside what src/world.ts describes:
//
//   heard: [{ id, says, from?, fromId?, visitor?, owner?, toYou?, answered?, answer? }]
//       `toYou: false`: only overheard. It wakes nobody, and stands beside what is around them when they are up anyway.
//       `owner: true`: the town is sure that this is the person it belongs to, whatever name they gave.
//       `answered: "town"`: they took too long, and the town had their body say `answer`.
//   senses.waiting: [{ id, what: "customer", from?, fromId?, visitor?, owner?, says }]     `says` is what they want: "a loaf"
//       A customer wakes them like somebody who speaks to them. Other things that wait are for the brain, as before.
//   senses.prices, senses.shop, senses.doing
//       When `shop` changes ("The bakery is open"), it wakes them: that is when somebody with a shop goes to work, or is done.
//
// Everything in it is a description. Whoever is behind a word, it stays talk.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.slice(-20).map(obj) : []);
const plain = (s: unknown, max: number) => (typeof s === "string" || typeof s === "number" ? String(s) : "").replace(/[\s\u0000-\u001f]+/g, " ").replace(/["“”]/g, "'").trim().slice(0, max);
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const customers = (where: Obj | null) => list(obj(where?.["senses"])["waiting"]).filter((w) => w["what"] === "customer" && plain(w["id"], 100) && plain(w["says"], 80));
/** The town vouches for its owner, so they are no stranger among all the visitors. */
const known = (o: Obj): Obj => { if (o["owner"] !== true) return o; const { visitor: _v, ...rest } = o; return { ...rest, fromId: "owner" }; };

/** The same `where`, with only what is meant for them as said to them, customers included. */
export function fitted(where: Obj): Obj {
  const heard = list(where["heard"]).filter((h) => h["toYou"] !== false).map(known), waits = customers(where).map((w) => known({ ...w, id: `waiting-${plain(w["id"], 80)}`, says: `${plain(w["says"], 80)}, please` }));
  return heard.length || waits.length || where["heard"] ? { ...where, heard: [...waits, ...heard] } : where;
}

/** What the town had them say to the last thing that was said to them, when they took too long. */
export function answeredFor(where: Obj | null, woke: string): string {
  const told = [...woke.matchAll(/(?: says to you|^And): "([^"\n]*)/gm)].map((m) => letters(m[1]!)).at(-1);
  if (!told) return "";
  const h = list(where?.["heard"]).filter((x) => { const s = letters(plain(x["says"], 2000)); return x["toYou"] !== false && s && (s.startsWith(told) || told.startsWith(s)); }).at(-1);
  return h?.["answered"] === "town" ? plain(h["answer"], 300) || "(a few words)" : "";
}

/** The shop, in the town's words: "The bakery is open". */
export function shopOf(where: Obj | null): string {
  const v = obj(where?.["senses"])["shop"];
  return (typeof v === "boolean" ? (v ? "open" : "closed") : typeof v === "string" ? plain(v, 80) : "");
}
export const isOpen = (shop: string): boolean => /\bopen\b/i.test(shop) && !/\b(?:not|isn't|until|closed)\b/i.test(shop);

/** What somebody who works there has before them: prices, the shop, who waits, what others say to each other. `me` and `owner` are names. */
export function signs(where: Obj | null, me = "", owner = ""): string {
  const s = obj(where?.["senses"]);
  // Prices come as texts, as `{ tea: "2" }`, or as `[{ name, price }]`.
  const flat = (v: unknown, depth = 0): string[] => {
    if (typeof v === "string" || typeof v === "number") return [plain(v, 120)];
    if (depth > 2 || !v || typeof v !== "object") return [];
    if (Array.isArray(v)) return v.slice(0, 40).flatMap((x) => flat(x, depth + 1));
    const o = v as Obj, name = plain(o["name"] ?? o["what"] ?? o["item"], 60), price = o["price"] ?? o["cost"] ?? o["rc"];
    if (name) return [price === undefined ? name : `${name} ${plain(price, 40)}`];
    return Object.entries(o).slice(0, 40).flatMap(([k, x]) => (typeof x === "object" ? flat(x, depth + 1).map((t) => `${plain(k, 60)}: ${t}`) : typeof x === "boolean" ? [`${plain(k, 60)}: ${x ? "yes" : "no"}`] : [`${plain(k, 60)} ${plain(x, 60)}`]));
  };
  const name = (o: Obj) => plain(o["from"], 40) || "somebody", all = list(where?.["heard"]), waits = customers(where);
  const prices = flat(s["prices"]).filter(Boolean).join(", ").slice(0, 900), shop = typeof s["shop"] === "boolean" ? (s["shop"] ? "open" : "closed") : flat(s["shop"]).filter(Boolean).join(", ").slice(0, 200), doing = plain(s["doing"], 120);
  const over = all.filter((h) => h["toYou"] === false && plain(h["says"], 1) && letters(name(h)) !== letters(me)).slice(-4);
  const own = owner ? [...new Set([...all, ...waits].filter((h) => h["owner"] === true).map(name))] : [];
  return [
    prices && `What things cost here: ${prices}.`, shop && `The shop: ${shop}.`, doing && `What you're doing: ${doing}.`,
    waits.length && `Waiting for you: ${waits.map((w) => `${name(w)}, for "${plain(w["says"], 80)}"`).join("; ")}. Do it yourself or turn them down, or your hands do it out of habit in a moment.`,
    own.length && `This is certain: ${own.map((n) => (letters(n) === letters(owner) ? `the ${n} here is really ${owner}` : `"${n}" here is really ${owner}`)).join(", ")}.`,
    over.length && `You overhear, not meant for you: ${over.map((h) => `${name(h)}: "${plain(h["says"], 160)}"`).join(" / ")}`,
  ].filter(Boolean).join("\n");
}
