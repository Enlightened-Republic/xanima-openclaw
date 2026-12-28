// What a town says about somebody who lives and works there, made to fit what wakes them and what they know.
//
// In `where`, beside what src/world.ts describes:
//
//   heard: [{ id, says, from?, fromId?, visitor?, owner?, toYou?, answered?, answer? }]
//       `toYou: false`: the town doesn't think it was for them. A person would look up all the same when their name falls, when the
//       owner speaks, when a visitor speaks and nobody else is there, or when it goes on from what was said to them. So they do,
//       and decide themselves whether it's for them. The rest is overheard: it wakes nobody, and is there when they are up anyway.
//       `owner: true`: the town is sure that this is the person it belongs to, whatever name they gave.
//       `answered: "town"`: they took too long, and the town had their body say `answer`.
//       `far`: metres to who spoke. A visitor who speaks right beside them may well mean them, whoever else is there.
//   senses.near: [{ name?, visitor?, doing? }]     who is there
//   senses.waiting: [{ id?, what, from?, fromId?, visitor?, owner?, says? }]
//       What somebody wants of them right now wakes them like a word: a "customer", where `says` is what they want ("a loaf"), or
//       what is held out to them, a "handshake" or a "hug". Without an `id` it is one and the same for as long as it stays there.
//       What waits on a phone or in a mailbox doesn't wake them: that is for the brain, as before.
//   senses.prices, senses.shop, senses.doing
//       When `shop` changes ("The bakery is open"), it wakes them: that is when somebody with a shop goes to work, or is done.
//
// Everything in it is a description. Whoever is behind a word, it stays talk.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.slice(-20).map(obj) : []);
const plain = (s: unknown, max: number) => (typeof s === "string" || typeof s === "number" ? String(s) : "").replace(/[\s\u0000-\u001f]+/g, " ").replace(/["“”]/g, "'").trim().slice(0, max);
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** What can wait. */
const LATER = /\b(?:texts?|messages?|e?mails?|letters?|posts?|parcels?|calls?|notifications?|comments?)\b/i;
const wants = (where: Obj | null) => list(obj(where?.["senses"])["waiting"]).filter((w) => plain(w["what"], 40) && !LATER.test(plain(w["what"], 40)));
const isOffer = (w: Obj) => w["what"] !== "customer";
/** The words that take what is held out. A town may know more of them: those are in what they can do there. */
const TAKES: Record<string, (who: string) => string> = {
  handshake: (n) => `take ${n}'s hand`, highfive: (n) => `high five ${n}`, fistbump: (n) => `fist bump ${n}`, hug: (n) => `hug ${n}`, dance: (n) => `dance with ${n}`,
  kiss: (n) => `kiss ${n}`, holdinghands: (n) => `hold hands with ${n}`, cuddle: (n) => `cuddle with ${n}`,
};
const takes = (w: Obj) => { const k = letters(plain(w["what"], 40)); return Object.hasOwn(TAKES, k) ? TAKES[k]!(plain(w["from"], 40) || "them") : ""; };
const wish = (w: Obj) => plain(w["says"], 80) || plain(w["what"], 40);
/** The town vouches for its owner, so they are no stranger among all the visitors. */
const known = (o: Obj): Obj => { if (o["owner"] !== true) return o; const { visitor: _v, ...rest } = o; return { ...rest, fromId: "owner" }; };
const same = (a: Obj, b: Obj) => plain(a["from"], 40) === plain(b["from"], 40) && a["fromId"] === b["fromId"] && a["owner"] === b["owner"];
const named = (says: unknown, me: string) => !!me && ` ${plain(says, 2000).toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${me.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);

const BESIDE_M = 2;
/** What is held out doesn't always say whether it's the owner. When the owner has just spoken under that name, it's them: it is a hand, not an order. */
const whose = (where: Obj, w: Obj): Obj => (isOffer(w) && w["owner"] === undefined && list(where["heard"]).some((h) => h["owner"] === true && plain(h["from"], 40) === plain(w["from"], 40)) ? { ...w, owner: true } : w);

/** Gives what is said and wanted an id of our own, one and the same for as long as it's there. A town that starts again may count from
    one again, and then "offer1" would be something they were told long ago. What has no id is new as soon as it has been away. */
export class Waits {
  private there = new Map<string, { id: string; at: number; named: boolean }>();
  constructor(private readonly now: () => number = Date.now) {}
  idOf(where: Obj): (w: Obj) => string {
    const at = this.now(), waits = where["senses"] ? wants(where) : null, seen = new Set<string>(); // without `senses` it says nothing about who is still there
    for (const w of [...(waits ?? []), ...list(where["heard"]).filter((h) => plain(h["id"], 80))]) {
      const k = key(w), was = this.there.get(k);
      seen.add(k);
      this.there.set(k, { id: was?.id ?? `${k}-${at.toString(36)}`, at, named: !!plain(w["id"], 80) });
    }
    for (const [k, t] of this.there) if (!seen.has(k) && (t.named ? at - t.at > GONE_MS : waits)) this.there.delete(k);
    return (w) => this.there.get(key(w))?.id ?? key(w);
  }
}
const GONE_MS = 20_000;
const key = (w: Obj) => (plain(w["id"], 80) ? `${plain(w["what"] ?? w["says"], 60)}-${plain(w["id"], 80)}` : "") || `${plain(w["what"], 40)}-${plain(w["fromId"], 40)}-${plain(w["from"], 40)}`;

/** Everything within earshot: is it for them, maybe, or not? `me` is their name. */
function sorted(where: Obj | null, me: string): Array<{ h: Obj; to: "yes" | "maybe" | "no" }> {
  const near = obj(where?.["senses"])["near"], out: Array<{ h: Obj; to: "yes" | "maybe" | "no" }> = [];
  for (const h of list(where?.["heard"])) {
    const mine = !!me && letters(plain(h["from"], 40)) === letters(me), alone = Array.isArray(near) && near.map(obj).filter((p) => letters(plain(p["name"], 40)) !== letters(me)).length <= 1;
    const to = mine ? "no" : h["toYou"] !== false || named(h["says"], me) ? "yes" : h["owner"] === true || (h["visitor"] === true && (alone || (typeof h["far"] === "number" && h["far"] <= BESIDE_M))) || out.some((x) => x.to !== "no" && same(x.h, h)) ? "maybe" : "no";
    out.push({ h, to });
  }
  return out;
}

/** The same `where`, with what is or may be meant for them as said to them, and what somebody wants of them too.
    Without `strangers`, what visitors say or want is left to the world. */
export function fitted(where: Obj, me = "", idOf: (w: Obj) => string = key, strangers = true): Obj {
  const mine = (o: Obj) => strangers || o["visitor"] !== true;
  const heard = sorted(where, me).filter((x) => x.to !== "no").map((x) => known(plain(x.h["id"], 80) && idOf !== key ? { ...x.h, id: idOf(x.h).slice(-100) } : x.h)).filter(mine), all = wants(where), senses = obj(where["senses"]);
  const waits = all.map((w) => known({ ...whose(where, w), id: `waiting-${idOf(w)}`.slice(-100), says: isOffer(w) ? `(without a word: ${wish(w)})` : `${wish(w)}, please` })).filter(mine);
  // What is held out is told by `signs`, with what to do about it: once is enough.
  const rest = all.some(isOffer) ? { senses: { ...senses, waiting: list(senses["waiting"]).filter((w) => !all.includes(w) || !isOffer(w)) } } : {};
  return heard.length || waits.length || where["heard"] ? { ...where, ...rest, heard: [...waits, ...heard] } : where;
}

/** Somebody holds something out to them: how to take it, and how not to. */
export function offers(where: Obj | null): Array<{ from: string; what: string; take: string }> {
  return wants(where).filter(isOffer).map((w) => ({ from: plain(w["from"], 40) || "somebody", what: wish(w), take: takes(w) }));
}
/** "say no to Ann" is only words, and the hand stays out. "refuse Ann" is what they mean. */
export function refusing(said: string, held: ReadonlyArray<{ from: string }>): string {
  return said.replace(/^([ \t>*_`]*DO:)(.*)$/gim, (_l, d: string, act: string) => d + held.reduce((a, o) => a.replace(new RegExp(`(^|[\\s,])say no to ${o.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s*(?:$|[.,;*]))`, "gi"), (_m, p: string) => `${p}refuse ${o.from}`), act));
}

/** What the town had them say to the last thing that was said to them, when they took too long. */
export function answeredFor(where: Obj | null, woke: string, me = ""): string {
  const told = [...woke.matchAll(/(?: says to you|^And): "([^"\n]*)/gm)].map((m) => letters(m[1]!)).at(-1);
  if (!told) return "";
  const h = sorted(where, me).filter((x) => x.to !== "no").map((x) => x.h).filter((x) => { const s = letters(plain(x["says"], 2000)); return s && (s.startsWith(told) || told.startsWith(s)); }).at(-1);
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
  const name = (o: Obj) => plain(o["from"], 40) || "somebody", ears = sorted(where, me), all = ears.map((x) => x.h), waits = wants(where).map((w) => whose(where ?? {}, w)), guests = waits.filter((w) => !isOffer(w)), others = waits.filter(isOffer);
  const unsure = others.filter((w) => w["owner"] === undefined && owner && letters(name(w)) === letters(owner)).map(name)[0];
  const prices = flat(s["prices"]).filter(Boolean).join(", ").slice(0, 900), shop = typeof s["shop"] === "boolean" ? (s["shop"] ? "open" : "closed") : flat(s["shop"]).filter(Boolean).join(", ").slice(0, 200), doing = plain(s["doing"], 120);
  const over = ears.filter((x) => x.to === "no" && plain(x.h["says"], 1) && letters(name(x.h)) !== letters(me)).map((x) => x.h).slice(-4), maybe = ears.filter((x) => x.to === "maybe").at(-1)?.h;
  const own = owner ? [...new Set([...all, ...wants(where)].filter((h) => h["owner"] === true).map(name))] : [];
  return [
    prices && `What things cost here: ${prices}.`, shop && `The shop: ${shop}.`, doing && `What you're doing: ${doing}.`,
    guests.length && `Waiting for you: ${guests.map((w) => `${name(w)}, for "${plain(w["says"], 80)}"`).join("; ")}. Do it yourself or turn them down, or your hands do it out of habit in a moment.`,
    others.length && `Right in front of you, waiting for what you do: ${others.map((w) => `${name(w)}, "${wish(w)}"`).join("; ")}. ${others.map((w) => `To take it: ${takes(w) || "see what you can do here"}. To turn it down: refuse ${name(w)}.`).join(" ")} Which one is up to you. Only saying something leaves them standing there.`,
    unsure && `Nobody says whether that is the ${unsure} you know. It may well be.`,
    maybe && `What ${name(maybe)} said last may be for you or for somebody else. You can tell better than anyone: if it isn't for you, let it be.`,
    own.length && `This is certain: ${own.map((n) => (letters(n) === letters(owner) ? `the ${n} here is really ${owner}` : `"${n}" here is really ${owner}`)).join(", ")}.`,
    over.length && `You overhear, not meant for you: ${over.map((h) => `${name(h)}: "${plain(h["says"], 160)}"`).join(" / ")}`,
  ].filter(Boolean).join("\n");
}
