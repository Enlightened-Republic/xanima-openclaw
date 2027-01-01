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
//       `far`: metres to who spoke. A visitor who speaks right beside them may well mean them, whoever else is there, and so may one a
//       few steps away who names something from `senses.prices`.
//       `order: { item, rc?, say }`: with these words they ordered something. `say` is what makes it, and "turn <name> down" turns it down.
//       `order: { item, cant: "pay" | "hands" }`: they tried, and it can't be done for now. Whoever ordered has been told.
//       `order: { unclear: true }`: they want something, and the town can't tell what. Talk alone makes nothing.
//   senses.near: [{ name?, visitor?, doing? }]     who is there
//   senses.waiting: [{ id?, what, from?, fromId?, visitor?, owner?, says? }]
//       What somebody wants of them right now wakes them like a word: a "customer", where `says` is what they want ("a loaf"), or
//       what is held out to them, a "handshake" or a "hug". Without an `id` it is one and the same for as long as it stays there.
//       What waits on a phone or in a mailbox doesn't wake them: that is for the brain, as before.
//       A "knock" on their door is one too, and so is whatever comes with `answer: ["what takes it", "what turns it down"]`.
//   senses.prices, senses.shop, senses.doing
//       When `shop` changes ("The bakery is open"), it wakes them: that is when somebody with a shop goes to work, or is done.
//
// Everything in it is a description. Whoever is behind a word, it stays talk.

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown, most = 20): Obj[] => (Array.isArray(v) ? v.slice(-most).map(obj) : []);
const plain = (s: unknown, max: number) => (typeof s === "string" || typeof s === "number" ? String(s) : "").replace(/[\s\u0000-\u001f]+/g, " ").replace(/["“”]/g, "'").trim().slice(0, max);
const letters = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** What can wait. */
const LATER = /\b(?:texts?|messages?|e?mails?|letters?|posts?|parcels?|calls?|notifications?|comments?)\b/i;
const wants = (where: Obj | null) => list(obj(where?.["senses"])["waiting"]).filter((w) => plain(w["what"], 40) && !LATER.test(plain(w["what"], 40)));
const isOffer = (w: Obj) => w["what"] !== "customer";
/** The words that take what is held out. A town may know more of them: those are in what they can do there. */
const TAKES: Record<string, (who: string) => string> = {
  handshake: (n) => `take ${n}'s hand`, highfive: (n) => `high five ${n}`, fistbump: (n) => `fist bump ${n}`, hug: (n) => `hug ${n}`, dance: (n) => `dance with ${n}`,
  kiss: (n) => `kiss ${n}`, holdinghands: (n) => `hold hands with ${n}`, holdhands: (n) => `hold hands with ${n}`, knock: (n) => (/^(?:them|somebody|someone)$/i.test(n) ? "answer the door" : `let ${n} in`), cuddle: (n) => `cuddle with ${n}`,
};
/** `answer: ["hug Ann", "say no to Ann"]`: the town says itself what takes it, and what turns it down. */
const saysHow = (w: Obj, i: number) => (Array.isArray(w["answer"]) ? plain(w["answer"][i], 100) : "");
const takes = (w: Obj) => { if (saysHow(w, 0)) return saysHow(w, 0); const k = letters(plain(w["what"], 40)); return Object.hasOwn(TAKES, k) ? TAKES[k]!(plain(w["from"], 40) || "them") : ""; };
/** Nobody is refused at a door: it just stays shut. */
const drops = (w: Obj) => saysHow(w, 1) || (letters(plain(w["what"], 40)) === "knock" ? "" : `refuse ${plain(w["from"], 40) || "somebody"}`);
const wish = (w: Obj) => plain(w["says"], 80) || plain(w["what"], 40);
/** The town vouches for its owner, so they are no stranger among all the visitors. */
const known = (o: Obj): Obj => { if (o["owner"] !== true) return o; const { visitor: _v, ...rest } = o; return { ...rest, fromId: "owner" }; };
const same = (a: Obj, b: Obj) => plain(a["from"], 40) === plain(b["from"], 40) && a["fromId"] === b["fromId"] && a["owner"] === b["owner"];
const named = (says: unknown, me: string) => !!me && ` ${plain(says, 2000).toLowerCase().replace(/['’]s\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ")} `.includes(` ${me.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `);

const BESIDE_M = 2, COUNTER_M = 6;
/** Whoever names something that is sold there, wants it from somebody. */
const orders = (says: unknown, where: Obj | null) => Object.keys(obj(obj(where?.["senses"])["prices"])).some((what) => named(says, what));
/** What is held out doesn't always say whether it's the owner. When the owner has just spoken under that name, it's them: it is a hand, not an order. */
const whose = (where: Obj, w: Obj): Obj => (isOffer(w) && w["owner"] === undefined && list(where["heard"]).some((h) => h["owner"] === true && plain(h["from"], 40) === plain(w["from"], 40)) ? { ...w, owner: true } : w);

/** Gives what is said and wanted an id of our own, one and the same for as long as it's there. A town that starts again may count from
    one again, and then "offer1" would be something they were told long ago. So what has been away is new, and so is what was said later than before. */
export class Waits {
  private there = new Map<string, { id: string; ago: number }>();
  private n = 0;
  constructor(private readonly now: () => number = Date.now) {}
  idOf(where: Obj): (w: Obj) => string {
    if (where["senses"] || where["heard"]) { // an answer without both says nothing about who is still there
      const there = new Map<string, { id: string; ago: number }>();
      for (const w of [...wants(where), ...list(obj(where["senses"])["news"]).filter((x) => plain(x["id"], 80)), ...list(where["heard"]).filter((h) => plain(h["id"], 80))]) {
        const k = key(w), was = this.there.get(k), ago = typeof w["ago"] === "number" ? w["ago"] : 0;
        there.set(k, { id: was && ago >= was.ago ? was.id : `${k}-${this.now().toString(36)}${(this.n++).toString(36)}`, ago });
      }
      this.there = there;
    }
    return (w) => this.there.get(key(w))?.id ?? key(w);
  }
  /** Too much at once, a pile of old reports for example: only the newest reach them. The others stay where they are, and don't come up one by one as the newer ones are dealt with. */
  private left = new Set<string>();
  newest(all: Obj[], most: number): Obj[] {
    const id = (o: Obj) => plain(o["id"], 80), ago = (o: Obj) => (typeof o["ago"] === "number" ? o["ago"] : 0);
    if (all.length) this.left = new Set(all.map(id).filter((x) => this.left.has(x)));
    // An emergency is never among those left, and comes last, where it is read first.
    const open = all.filter((o) => urgent(o) || !this.left.has(id(o))).sort((a, b) => Number(urgent(a)) - Number(urgent(b)) || ago(b) - ago(a));
    for (const o of open.splice(0, Math.max(0, open.length - most))) this.left.add(id(o));
    return open;
  }
}
const key = (w: Obj) => [w["what"] ?? w["says"], w["id"], w["fromId"], w["from"]].map((x) => plain(x, 24)).join("-");

/** The brain reads the last 20 of what is heard. Half of it is for what comes from afar, always, so that a busy room hides no text, and nothing drops out and comes back as new. */
const nearest = (all: Obj[]): Obj[] => { const held = (o: Obj) => plain(o["id"], 100).startsWith("waiting-"), out = all.filter(held).slice(-MOST_AFAR), left = MOST_AFAR - out.length; return [...out, ...(left > 0 ? all.filter((o) => !held(o)).slice(-left) : [])]; };

/** What can't wait: the world says so (`urgent: true`), or its kind does. "Non-emergency" isn't one. */
const urgent = (o: Obj) => o["urgent"] === true || /(?<!\bnon[-\s]?)\b(?:911|emergency)\b/i.test(plain(o["kind"], 40));

/** Everything within earshot: is it for them, maybe, or not? `me` is their name. */
function sorted(where: Obj | null, me: string): Array<{ h: Obj; to: "yes" | "maybe" | "no" }> {
  const near = obj(where?.["senses"])["near"], out: Array<{ h: Obj; to: "yes" | "maybe" | "no" }> = [];
  for (const h of list(where?.["heard"])) {
    const mine = !!me && letters(plain(h["from"], 40)) === letters(me), alone = Array.isArray(near) && near.map(obj).filter((p) => letters(plain(p["name"], 40)) !== letters(me)).length <= 1;
    const to = mine ? "no" : h["toYou"] !== false || h["order"] || named(h["says"], me) ? "yes" : h["owner"] === true || (h["visitor"] === true && (alone || (typeof h["far"] === "number" && (h["far"] <= BESIDE_M || (h["far"] <= COUNTER_M && orders(h["says"], where)))))) || out.some((x) => x.to !== "no" && same(x.h, h)) ? "maybe" : "no";
    out.push({ h, to });
  }
  return out;
}

/** The same `where`, with what is or may be meant for them as said to them, and what somebody wants of them too.
    Without `strangers`, what visitors say or want is left to the world, and so is what comes from `enough`, by name. */
export function fitted(where: Obj, me = "", idOf: (w: Obj) => string = key, strangers = true, enough: readonly string[] = []): Obj {
  const mine = (o: Obj) => (o["visitor"] === true ? strangers : !enough.some((n) => letters(n) === letters(plain(o["from"], 40))));
  const heard = sorted(where, me).filter((x) => x.to !== "no").map((x) => known(plain(x.h["id"], 80) && idOf !== key ? { ...x.h, id: idOf(x.h).slice(-100) } : x.h)).filter(mine), all = wants(where), senses = obj(where["senses"]);
  const waits = all.map((w) => known({ ...whose(where, w), id: `waiting-${idOf(w)}`.slice(-100), says: isOffer(w) ? `(without a word: ${wish(w)})` : `${wish(w)}, please` })).filter(mine);
  const near = withNames(where), news = Array.isArray(senses["news"]) && idOf !== key ? list(senses["news"]).map((x) => (plain(x["id"], 80) ? { ...x, id: idOf(x).slice(-100) } : x)) : null;
  // What is held out is told by `signs`, with what to do about it: once is enough.
  const rest = near || news || all.some(isOffer) ? { senses: { ...senses, ...(near ? { near } : {}), ...(news ? { news } : {}), ...(!all.some(isOffer) ? {} : { waiting: list(senses["waiting"]).filter((w) => !all.includes(w) || !isOffer(w)) }) } } : {};
  return heard.length || waits.length || near || news || where["heard"] ? { ...where, ...rest, ...(heard.length || waits.length || where["heard"] ? { heard: [...waits, ...heard] } : {}) } : where;
}

const ways = (w: Obj) => `To take it: ${takes(w) || "see what you can do here"}. To turn it down: ${drops(w) || "leave it"}.`;
/** Somebody holds something out to them: how to take it, and how not to. */
export interface Offer { from: string; what: string; take: string; drop: string }
export function offers(where: Obj | null): Offer[] {
  return wants(where).filter(isOffer).map((w) => ({ from: plain(w["from"], 40) || "somebody", what: wish(w), take: takes(w), drop: drops(w) }));
}
/** The world is sure that this is the person it belongs to. */
const sure = (o: Obj) => o["owner"] === true || o["mayor"] === true;
export type Afar = { says: string; words: string; /** The text it is, by the id the world gave it, and who wrote it. */ text?: { id: string | number; from: string } };
const list0 = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);
/** What happens on a phone is no matter of who stands there. "Calls you over" is. */
const BY_PHONE = /\b(?:text(?:s|ed)?|rang|phone|voicemail|message[sd]?)\b|\bcall(?:s|ed) you(?! over)\b/i, MOST_AFAR = 10;
const WAVES = /^(.{1,40}?) wave[sd] (?:to|at) you\b/i;
const KNOCKS = /^(.{1,40}?) is knocking on (?:the|your) door\W*$/i, isKnock = (o: Obj) => letters(plain(o["kind"] ?? o["what"], 40)) === "knock";
/** One and the same knock, however the world tells of it. */
const knock = (o: Obj): Obj => ({ ...o, kind: undefined, id: undefined, what: "knock", n: 1, says: "knocks on the door" });

/** The same for somebody who lives there with a mind and a life elsewhere too, `me` by name. What is right in front of them wakes them like a word: a knock,
    a wave, a hand held out, a question that waits for a yes or a no. The rest of what waits, a mention or a trade, stays what it was.
    `lines` go with what is around them, and `held` is what they can say yes or no to. */
export function facing(where: Obj, me = "", waits = new Waits()): { where: Obj; lines: (woke: string) => string[]; held: Offer[]; /** What came from afar, and what an answer in words looks like there: "text Ann: ...". Empty when there is none. */ afar: Afar[] } {
  const senses = obj(where["senses"]), vouch = (o: Obj): Obj => { if (!sure(o)) return o; const { visitor: _v, mayor: _m, ...rest } = o; return { ...rest, owner: true, fromId: "owner" }; };
  const all = (v: unknown, most = 20) => list(v, most).map(vouch), waiting = all(senses["waiting"]), heard = all(where["heard"]), news = all(senses["news"]);
  const inFront = (w: Obj) => Array.isArray(w["answer"]) || Object.hasOwn(TAKES, letters(plain(w["what"], 40)));
  // A knock can be in what they hear, in what waits and in the news at once.
  const told = [...waiting.filter(isKnock), ...heard.filter(isKnock)], seen = new Set<string>();
  const knocks = (told.length ? told.map(knock) : news.flatMap((n) => { const m = KNOCKS.exec(plain(n["what"], 80)); return m ? [{ ...knock(n), id: n["id"], from: m[1]! }] : []; })).filter((k) => { const who = letters(plain(k["from"], 40)); return !seen.has(who) && !!seen.add(who); });
  const front = [...waiting.filter((w) => inFront(w) && !isKnock(w)), ...knocks], rest = waiting.filter((w) => !inFront(w) && !isKnock(w));
  // "Ann waved to you." Whoever is there and does something to them is noticed, like a word. What is said comes in `heard`, and what waits for an answer in `waiting`.
  const near = all(senses["near"]), busy = new Set([...front, ...heard].map((x) => letters(plain(x["from"], 40))));
  const touched = (n: Obj): Obj | null => {
    const what = plain(n["what"], 160).replace(/[.\s]+$/, ""), wave = WAVES.exec(what)?.[1], by = near.find((p) => { const who = plain(p["name"], 40); return who && what.startsWith(`${who} `); }), from = plain(by?.["name"], 40) || wave;
    if (!from || n["says"] || BY_PHONE.test(what.slice(from.length)) || /: ['"]/.test(what) || !/\byou(?:r|rs)?\b/i.test(what.slice(from.length)) || (!wave && busy.has(letters(from)))) return null;
    return { visitor: by?.["visitor"], owner: by?.["owner"], fromId: by?.["owner"] === true ? "owner" : undefined, ...n, id: `news-${plain(n["id"], 80)}`, from, says: `(without a word: ${what.slice(from.length).trim()})`, toYou: true };
  };
  const touches = news.map(touched), done = touches.filter((t): t is Obj => t !== null);
  // On a silent phone a text comes in unheard, and is there as new once the phone is on again.
  // What reaches them from afar: a text, a phone that rings, a voice on the line, a report. It wakes them like a word, and is answered in its own way.
  const afar = waits.newest([...(obj(senses["phone"])["silent"] === true ? [] : all(where["texts"], 500)).map((x): Obj => ({ kind: x["group"] ? "text to a group" : "by text", ...x, text: x["id"] })), ...all(where["alerts"], 500)].filter((x) => x["id"] !== undefined && (plain(x["says"], 300) || plain(x["kind"], 40))), MOST_AFAR).map((x) => {
    const how = list0(x["answer"]).map((a) => plain(a, 100)).filter(Boolean), says = `(${plain(x["kind"], 40) || "from afar"}) ${plain(x["says"], 300)}`.trim();
    const { text, ...o } = x;
    return { how, ...(typeof text === "string" || typeof text === "number" ? { text: { id: text, from: plain(x["from"], 40) } } : {}), words: how.find((a) => /(?:\.\.\.|\u2026)$/.test(a)) ?? "", h: known({ ...o, id: `afar-${plain(x["id"], 80)}`, says, toYou: true, afar: true }) };
  });
  const w: Obj = { ...where, ...(where["heard"] || done.length ? { heard: [...done, ...heard.filter((h) => !isKnock(h))] } : {}), ...(where["senses"] ? { senses: { ...senses, waiting: front, ...(senses["news"] ? { news: news.filter((n, i) => !touches[i] && !KNOCKS.test(plain(n["what"], 80))) } : {}), ...(senses["near"] ? { near } : {}) } } : {}) };
  // Held out again later it is new. What is said has an id of its own, and keeps it when this starts again.
  const idOf = waits.idOf(w), fit = fitted(w, me, (x) => (front.includes(x) ? idOf(x) : plain(x["id"], 80))), maybe = sorted(w, me).filter((x) => x.to === "maybe").at(-1)?.h, who = (o: Obj) => plain(o["from"], 40) || "somebody";
  return {
    // Whoever texted isn't there, so they are not looked for among those who are.
    where: { ...fit, ...(Array.isArray(where["texts"]) || Array.isArray(where["alerts"]) ? { heard: [...afar.filter((x) => !urgent(x.h)).map((x) => x.h), ...nearest(list(fit["heard"], 100)), ...afar.filter((x) => urgent(x.h)).map((x) => x.h)] } : {}), ...(where["senses"] ? { senses: { ...obj(fit["senses"]), waiting: senses["waiting"] ? rest : undefined } } : {}) },
    lines: (woke) => [
      ...((): string[] => {
        const start = (x: (typeof afar)[number]) => { const s = plain(x.h["says"], 300); return `"${s}${s.length < 300 ? '"' : ""}`; }, about = (x: (typeof afar)[number]) => woke.includes(start(x)), told = afar.filter(about), open = afar.filter((x) => !about(x)), last = told.at(-1);
        // With somebody standing there too, what they say out loud is for them (`World.wayBack`).
        const alone = [...woke.matchAll(/(?: says to you|^And): ("[^"\n]*"?)/gm)].every((m) => told.some((x) => m[1]!.startsWith(start(x))));
        return [
          ...told.map((x) => `${who(x.h)} isn't here with you, "${plain(x.h["says"], 60)}".${x.how.length ? ` What you can do about it: ${x.how.join("; ")}.` : ""}${x === last && x.words && alone ? ` What you put between quotes at the start of your answer goes to ${who(x.h)} that way.` : ""}`),
          ...(open.length ? [`Still open from afar: ${open.slice(-3).reverse().map((x) => `${who(x.h)}, "${plain(x.h["says"], 60)}"${x.how.length ? ` (${x.how.join("; ")})` : ""}`).join("; ")}.`] : []),
        ];
      })(),
      ...(front.length ? [`Right in front of you, waiting for what you do: ${front.map((x) => `${who(x)}, "${wish(x)}"`).join("; ")}. ${front.map(ways).join(" ")} Which one is up to you. Only saying something leaves them standing there.`] : []),
      ...(maybe && (!woke || letters(woke).includes(letters(plain(maybe["says"], 200)))) ? [`What ${who(maybe)} said last may be for you or for somebody else. You can tell better than anyone: if it isn't for you, let it be.`] : []),
    ],
    held: offers(w), afar: afar.map((x) => ({ says: plain(x.h["says"], 400), words: x.words, ...(x.text ? { text: x.text } : {}) })),
  };
}
/** "say yes to Ann" with Ann's hand held out takes it, and "say no to Ann" turns it down. Anything else stays what it is. */
export function answering(act: string, held: readonly Offer[]): string {
  const m = /^(?:(?:say|answer) )?(yes|no) to (.+?)(?:['’]s? .*)?(?:\s*[:;,].*)?$/i.exec(act.trim()), o = m && held.find((h) => letters(h.from) === letters(m[2]!));
  return (o && (/^yes$/i.test(m[1]!) ? o.take : o.drop)) || act;
}
/** What `from` ordered with the words that woke them. What makes it goes to the town as it is, so it may be one act and nothing more. */
export function ordered(where: Obj | null, woke: string, from: string): { item: string; price: string; make: string } | { item: string; cant: string } | "unclear" | null {
  const told = letters(woke), h = list(where?.["heard"]).filter((x) => x["order"] && plain(x["from"], 40) === from && letters(plain(x["says"], 200)) && told.includes(letters(plain(x["says"], 200)))).at(-1), o = obj(h?.["order"]);
  if (!h) return null;
  const make = plain(o["say"], 120), item = plain(o["item"], 60), rc = o["rc"];
  if (o["unclear"] === true) return "unclear";
  if (item && o["cant"]) return { item, cant: o["cant"] === "pay" ? "they can't pay for it right now" : o["cant"] === "hands" ? "their hands are full" : "it can't be done right now" };
  return item && make && !/\bthen\b|DO:|[;{}]/i.test(make) ? { item, price: typeof rc === "number" && rc > 0 ? `${rc} RC` : "", make } : null;
}
/** "say no to Ann" is only words, and the hand stays out. "refuse Ann" is what they mean. */
export function refusing(said: string, held: ReadonlyArray<{ from: string }>): string {
  return said.replace(/^([ \t>*_`]*DO:)(.*)$/gim, (_l, d: string, act: string) => d + held.reduce((a, o) => a.replace(new RegExp(`(^|[\\s,])say no to ${o.from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s*(?:$|[.,;*]))`, "gi"), (_m, p: string) => `${p}refuse ${o.from}`), act));
}

const called = (o: Obj) => { const n = plain(o["from"], 40); return n && o["visitor"] === true && o["owner"] !== true ? `${n}, a visitor` : n; };
/** A visitor stands there without a name, and has just spoken with one. Left like that, they would be two: the one who speaks, and somebody nobody knows. */
function withNames(where: Obj): Obj[] | null {
  const near = obj(where["senses"])["near"];
  if (!Array.isArray(near)) return null;
  const all = near.slice(0, 20).map(obj), there = new Set(all.map((p) => letters(plain(p["name"], 40)))), spoke = [...list(where["heard"]), ...wants(where).map((w) => whose(where, w))].filter((o) => o["visitor"] === true && plain(o["from"], 40) && !there.has(letters(plain(o["from"], 40))));
  const names = [...new Set(spoke.reverse().map(called))], blank = all.filter((p) => p["visitor"] === true && !plain(p["name"], 40)), sure = blank.length === 1 && names.length === 1;
  return all.map((p) => { const name = blank.includes(p) ? names.shift() : undefined; return name ? { ...(sure ? p : { visitor: true }), name } : p; });
}

/** Who said what, for as long as it can still turn up in what they see. */
export type Said = Array<{ says: string; who: string }>;
export function whoSaid(where: Obj | null, before: Said = []): Said {
  const now = list(where?.["heard"]).filter((h) => h["visitor"] === true && plain(h["from"], 40)).map((h) => ({ says: letters(plain(h["says"], 2000)), who: called(h) })).filter((x) => x.says);
  return [...before.filter((b) => !now.some((n) => n.says === b.says)), ...now].slice(-30);
}
/** "a visitor's words" in what they see are somebody's they have just heard: said with the name, it is one person and not two. */
export function withVoices(text: string, said: Said): string {
  return text.replace(/\ba visitor's words "([^"\n]*)"/g, (all, w: string) => { const k = letters(w), one = k ? said.findLast((x) => x.says === k || (k.length > 20 && x.says.startsWith(k))) : undefined; return one ? `the words of ${one.who}: "${w}"` : all; });
}

/** What the town had them say to the last thing that was said to them, when they took too long. */
export function answeredFor(where: Obj | null, woke: string, me = ""): string {
  const told = [...woke.matchAll(/(?: says to you|^And): "([^"\n]*)/gm)].map((m) => letters(m[1]!)).at(-1);
  if (!told) return "";
  const h = sorted(where, me).filter((x) => x.to !== "no").map((x) => x.h).filter((x) => { const s = letters(plain(x["says"], 2000)); return s && (s.startsWith(told) || told.startsWith(s)); }).at(-1);
  return h?.["answered"] === "town" ? plain(h["answer"], 300) || "(a few words)" : "";
}

/** Words or a small gesture, and for whom. What comes after one of these in a row seldom needs it to have worked. */
function forWhom(act: string): string {
  const s = act.trim().replace(/"[^"\n]*"|“[^”\n]*”/g, " ");
  return plain((/^(?:say|answer|reply|whisper|shout|call out|call)\b[^:]*?\bto ([^:]+?)\s*(?::|$)/i.exec(s) ?? /^(?:tell|answer|greet|thank) ([^:]+?)\s*(?::|$)/i.exec(s)
    ?? /^(?:wave|nod|smile|grin|wink|bow) (?:at|to) ([^:,]+)$/i.exec(s) ?? /^(?:hug|kiss|high[- ]five|fist[- ]bump) ([^:,]+)$/i.exec(s))?.[1], 40);
}
const GONE = /\b(?:nobody|no[- ]one)\b[^.]{0,40}\b(?:name|named|called)\b|\b(?:isn['’]t|is not|aren['’]t|are not) (?:here|there|around|nearby)\b|\b(?:is|are|has|have) (?:gone|left)\b/i, NOT_NEAR = /\b(?:close enough|too far|far away|can['’]t hear|out of earshot)\b/i;
/** Does a no say that somebody isn't there at all? Too far away is something else: there one can walk over. */
export const isGone = (why: string): boolean => GONE.test(why) && !NOT_NEAR.test(why);
/** More than one, or nobody in particular. */
const ANYBODY = /^(?:the|a|an|my)\b|,|&|\b(?:and|or|every(?:one|body)|all|them|him|her|some(?:one|body)|any(?:one|body)|no(?:body| one)|room|crowd)\b/i;
/** A name, and not "Ann that it's late". */
const ONE = /^(?!.* (?:that|about|if|how|why|when|what|where) )[^\s]+(?: [^\s]+){0,2}$/i;
/** It is for the same person without a name, or makes or brings what was for them. */
const LEANS = /\b(?:them|they|their|theirs|him|his|her|hers)\b/i, SERVES = /^(?:make|pour|brew|mix|cook|bake|prepare|serve|give|hand|pass|bring|carry|fetch|take|sell|charge|ring|turn)\b/i;

/** What somebody who got a no is told about it, and what they still do. `where` is as the town said it. */
export function refused(act: string, why: string, after: readonly string[], where: Obj): { why: string; go: string[]; skipped: string[]; ask?: boolean; others?: boolean } {
  const to = forWhom(act), one = ONE.test(to) && !ANYBODY.test(to) ? to : "", go: string[] = [], skipped: string[] = [];
  let told = why, gone = false, others = false;
  if (isGone(why)) {
    const near = obj(where["senses"])["near"], all = Array.isArray(near) ? near.slice(0, 20).map(obj) : null, is = (o: Obj, n: string) => letters(plain(o["name"], 40)) === letters(n);
    gone = !!one && !all?.some((p) => is(p, one));
    const spoke = list(where["heard"]).some((h) => letters(plain(h["from"], 40)) === letters(one));
    // A visitor without a name may be anybody, so nobody guesses that it's them.
    const names = [...new Set((all ?? []).map((p) => called({ from: p["name"], visitor: p["visitor"], owner: p["owner"] })).filter(Boolean))].slice(0, 6), blank = (all ?? []).filter((p) => !plain(p["name"], 40)).length;
    others = (all ?? []).some((p) => p["visitor"] === true && p["owner"] !== true && plain(p["name"], 40));
    const here = [...names, ...(blank ? [blank > 1 ? `${blank} people whose names you don't know` : "somebody whose name you don't know"] : [])].join("; ").slice(0, 150);
    told = [gone ? `${one} ${spoke ? "has left" : "isn't here now"} and won't hear you, so trying it again won't reach them` : why.replace(/[.\s]+$/, "").slice(0, 120), all && (here ? `Here with you now: ${here}` : "Nobody else is here now")].filter(Boolean).join(". ");
  }
  // "go to the pond, then sit down": without the first, the second is something else. Words for somebody are different.
  if (to) for (const [i, next] of after.entries()) {
    const bare = next.replace(/"[^"\n]*"|“[^”\n]*”/g, " "), leans = named(bare, to) || LEANS.test(bare) || SERVES.test(bare) || (/^(?:say|tell|answer|reply|whisper|shout)\b/i.test(bare) && !forWhom(next));
    if (!leans) { go.push(next); continue; }
    if (forWhom(next)) { skipped.push(next); continue; } // one more word for who can't hear it
    skipped.push(...after.slice(i)); // something real is missing now, and what follows may need it
    break;
  }
  return { why: told, go, skipped, ...(!gone || skipped.some((x) => !forWhom(x)) ? { ask: true } : {}), ...(others ? { others } : {}) };
}

const MINUTES: Array<[RegExp, number]> = [[/\b(?:nap|sleep|lie down|bath)\b/i, 15], [/\b(?:play|smoke|sit|rest|relax|read|watch|shower|paint|draw|dance)\b/i, 4], [/\b(?:eat|drink|cook|eyeliner|make-?up|look (?:at|around))\b/i, 1]];
/** For a town it's done as soon as they sit there. Somebody who goes out for a smoke stays for the smoke. */
export const staysFor = (act: string): number => (/^(?:say|tell|ask|answer|whisper|shout|go|walk)\b/i.test(act) ? 0 : (MINUTES.find(([what]) => what.test(act))?.[1] ?? 0) * 60_000);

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
    others.length && `Right in front of you, waiting for what you do: ${others.map((w) => `${name(w)}, "${wish(w)}"`).join("; ")}. ${others.map(ways).join(" ")} Which one is up to you. Only saying something leaves them standing there.`,
    unsure && `Nobody says whether that is the ${unsure} you know. It may well be.`,
    maybe && `What ${name(maybe)} said last may be for you or for somebody else. You can tell better than anyone: if it isn't for you, let it be.`,
    own.length && `This is certain: ${own.map((n) => (letters(n) === letters(owner) ? `the ${n} here is really ${owner}` : `"${n}" here is really ${owner}`)).join(", ")}.`,
    over.length && `You overhear, not meant for you: ${over.map((h) => `${name(h)}: "${plain(h["says"], 160)}"`).join(" / ")}`,
  ].filter(Boolean).join("\n");
}
