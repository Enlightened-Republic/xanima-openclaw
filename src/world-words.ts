// Somebody else's words in what a world says (world.ts).
//
// A world is full of things others wrote: a letter, a sign, what somebody says at the bench. Two things
// follow from that. The agent has to see that they are someone's words and not the world's, and whatever
// it saves after reading them is not its own idea (outside-words.ts).
//
// A world where strangers can write is asked with `mark: true`, always. It may then put "[visitor 1]"
// wherever a stranger's words would be, and send the words apart:
//
//   { sees: ["On the wall: [visitor 1]"], visitors: [{ n: 1, visitor: true, fromId?, from?, says }] }
//
// `opened` reads the two together and puts the words back as a quote that says whose they are, so no
// text of a stranger's can pass for the world's own. A world that doesn't know `mark` answers as before.
//
// Without a mark, these count as others' words: anything of more than one word between quotes that the
// agent didn't just say itself, and an answer to an act that is longer than a sentence or two, because
// that is what a letter is. A short text of somebody's without quotes and without a mark can't be told
// from the world's own. It is remembered all the same, so a memory that repeats it is recognized.

const MARK = /\[visitor (\d{1,4})\]/g, SAYS = 300, IN_SENSES = 60, IN_TEXT = 200;
/** What `did` says is more than a word about it from here on. */
export const LONG = 120;
/** Left as the world made them: names of things, ids, and what is looked at apart. */
const AS_IS = new Set(["id", "fromId", "re", "town", "op", "kind", "jpeg", "grey", "visitors", "move", "can"]);

type Json = Record<string, unknown>;
/** What was read in a world, and whether somebody else's words were among it. */
export interface Heard { text: string; others: boolean }

/** One line, and nothing in it that could end the quote or look like a heading or a mark of ours. */
export const tame = (s: unknown, max: number): string => (typeof s === "string" ? s : "").replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/["“”„«»]/g, "'").replace(/\[/g, "(").replace(/\]/g, ")").trim().slice(0, max).trim();
export const quoted = (words: string): string => `a visitor's words "${words}"`;

/** The strangers' words of one answer, by number. */
export function visitorsIn(j: Json): Map<number, string> {
  const m = new Map<number, string>();
  for (const v of (Array.isArray(j["visitors"]) ? j["visitors"] : []).slice(0, 200) as Array<{ n?: unknown; says?: unknown } | null>) {
    const says = tame(v?.says, SAYS);
    if (Number.isSafeInteger(v?.n) && says) m.set(v!.n as number, says);
  }
  return m;
}
/** Said by the person the world belongs to, and the world is sure of it. Nobody else can say so: a name proves nothing. */
const sure = (v: unknown): boolean => { const o = v as Json | null | undefined; return o?.["owner"] === true || o?.["mayor"] === true; };
/** The same answer with the words where the marks are. `can` keeps its marks: what is there is what they say to do it. */
export function opened(j: Json): Json {
  const said = visitorsIn(j);
  if (!said.size) return j;
  // The marks that stand for words of whoever the world vouches for: it says so with the words, or where they are told.
  const own = new Map((j["visitors"] as Array<Json | null>).filter(sure).map((v) => [Number(v!["n"]), tame(v!["from"], 40) || "somebody"]));
  const vouch = (v: unknown, deep = 0): void => {
    if (!v || typeof v !== "object" || deep > 6) return;
    if (!Array.isArray(v) && sure(v)) { const o = v as Json, n = /^\s*\[visitor (\d{1,4})\]\s*$/.exec(typeof o["says"] === "string" ? o["says"] : "")?.[1]; if (n) own.set(Number(n), tame(o["from"], 40) || own.get(Number(n)) || "somebody"); }
    for (const x of Object.values(v)) vouch(x, deep + 1);
  };
  vouch(j);
  const all = (s: string) => { const m = /^\s*\[visitor (\d{1,4})\]\s*$/.exec(s); return m ? said.get(Number(m[1])) : undefined; };
  const open = (v: unknown, key: string, max: number, visitor: boolean, vouched = false): unknown => {
    if (typeof v === "string") {
      if (key === "says") { const w = all(v); if (w !== undefined) return w; }
      if (key === "from" || key === "name") { const w = all(v)?.slice(0, 40); if (w !== undefined) return visitor || vouched ? w : `a visitor called ${w}`; }
      // Already between quotes, such as `Ann says: "[visitor 1]"`: one pair is enough.
      return v.replace(/["“„]\[visitor (\d{1,4})\]["”“]/g, (whole, n: string) => { const w = said.get(Number(n)); return w === undefined ? whole : own.has(Number(n)) ? `"${w.slice(0, max)}"` : quoted(w.slice(0, max)); }).replace(MARK, (mark, n: string) => { const w = said.get(Number(n)); const of = own.get(Number(n)); return w === undefined ? mark : of ? `${of}'s words "${w.slice(0, max)}"` : quoted(w.slice(0, max)); });
    }
    if (Array.isArray(v)) return v.map((x) => open(x, key, max, false));
    if (!v || typeof v !== "object") return v;
    const o = v as Json;
    // All they say is a stranger's: then it is from one, also when the world forgot to say so.
    // Not for whoever the world vouches for.
    const theirs = !sure(o) && (o["visitor"] === true || (typeof o["says"] === "string" && all(o["says"]) !== undefined));
    const r: Json = Object.create(null) as Json;
    for (const [k, x] of Object.entries(o)) r[k] = AS_IS.has(k) ? x : open(x, k, k === "senses" ? IN_SENSES : k === "did" || k === "why" ? SAYS : max, theirs, sure(o));
    if (theirs) r["visitor"] = true;
    return { ...r };
  };
  return open(j, "", IN_TEXT, false) as Json;
}
/** What the marks in these stand for, by mark. */
export function marksOf(texts: readonly string[], said: Map<number, string>): Map<string, string> {
  return new Map(texts.flatMap((t) => [...t.matchAll(MARK)]).flatMap((m) => { const w = said.get(Number(m[1])); return w === undefined ? [] : [[m[0], w] as [string, string]]; }));
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Does somebody else speak in this? `own` is what the agent said itself, which may come back to it. */
export function othersSpeak(text: string, own = ""): boolean {
  if (/\ba visitor's words "/.test(text)) return true;
  const mine = ` ${words(own)} `;
  return [...text.matchAll(/["“„«]([^"“”„«»\n]+)["”“»]/g)].some((m) => { const w = words(m[1]!); return w.includes(" ") && !mine.includes(` ${w} `); });
}

/** The lines at the start of a turn (xanima-core's inner-everyday) that bring what others wrote. What somebody said earlier and what the agent said itself are memories. */
export function newsHeard(text: string): Heard | null {
  const block = /\[What you just know\]\n(?:[^\n]+(?:\n|$))*/.exec(text)?.[0];
  if (!block) return null;
  const lines = block.split("\n"), fresh = lines.filter((l) => /^(?:Waiting for you|New since you last looked): /.test(l));
  const others = fresh.some((l) => othersSpeak(l)) || lines.some((l) => /\ba visitor's words "/.test(l));
  return others ? { text: lines.filter((l) => fresh.includes(l) || othersSpeak(l)).join("\n"), others } : null;
}
