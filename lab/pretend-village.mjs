// A small village for lab/some-days.mjs: six places, a day with its light and weather, and people who can see and talk to each other.
//
//   PORT=… LOG=village.log PEOPLE='{"juniper":{"name":"Juniper","coat":"#d9a514","hair":"#5b3420"}}' [PAINTER=<path to playwright>] node lab/pretend-village.mjs
//
// It answers what src/world.ts and src/eyes.ts ask. With PAINTER each `see` is a drawing of what is there now.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const PLACES = {
  "the pond": { says: "Flat grey stones by the water, and a wooden jetty.", can: ["skip a stone", "feed the ducks", "sit on the jetty"] },
  "the bakery": { says: "It smells of bread. Buns are 2 acorns, soup is 3.", can: ["buy a bun", "buy a bowl of soup", "help knead the dough"] },
  "the hill": { says: "You can see the whole village from here. The wind is up.", can: ["fly the old kite", "lie in the grass", "pick wild flowers"] },
  "the workshop": { says: "Paint, brushes, wood and an old guitar for anyone to use.", can: ["paint a picture of …", "carve something: …", "play the guitar"] },
  "the square": { says: "A stone fountain, a bench and a notice board.", can: ["sit on the bench", "read the notice board", "pin a note: …"] },
};
const FOOD = /\b(?:bun|soup|tea)\b/;
const people = Object.fromEntries(Object.entries(JSON.parse(process.env.PEOPLE)).map(([id, p]) => [id, { id, ...p, place: `${p.name}'s cabin`, doing: "", has: [], acorns: 20, ate: Date.now(), heard: [], news: [], walk: null, finished: null }]));
for (const p of Object.values(people)) PLACES[`${p.name}'s cabin`] = { says: "A bed, a stove and a window.", can: ["make tea", "sit by the window", "tidy up"], home: p.id };
const board = [`Lantern evening at the pond on ${new Date(Date.now() + 86_400_000).toLocaleDateString("en-US", { weekday: "long" })} at 8 in the evening. Everyone is welcome.`], art = [], done = new Map();
const log = (kind, o) => { if (process.env.LOG) appendFileSync(process.env.LOG, `${JSON.stringify({ at: Date.now(), kind, ...o })}\n`); };
const plain = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9' ]+/g, " ").replace(/\s+/g, " ").trim();
const near = (p) => (p.walk ? [] : Object.values(people).filter((q) => q !== p && !q.walk && q.place === p.place));
const seen = (p, text, but) => { for (const q of near(p)) if (q !== but) q.news.push(text); };
const hour = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60; };
/** Different each day, the same all day. */
const sky = () => ["clear and cold", "light snow", "clear after the snow", "grey and mild"][Math.floor(Date.now() / 86_400_000) % 4];
const dark = () => hour() < 7 || hour() > 18;
const lanterns = () => board.day === new Date().getDate() && hour() >= 19.5;
const start = new Date().getDate();
board.day = new Date(Date.now() + 86_400_000).getDate();

function tick() {
  for (const p of Object.values(people)) if (p.walk && Date.now() >= p.walk.until) {
    p.place = p.walk.to; p.finished = { id: p.walk.id, what: `You've arrived at ${p.place}.` }; p.walk = null; p.doing = "";
    seen(p, `${p.name} arrives.`); log("arrives", { who: p.id, place: p.place });
  }
}
function can(p) {
  if (p.walk) return [];
  const all = [...PLACES[p.place].can, ...near(p).flatMap((q) => [`say to ${q.name}: …`, ...(p.has.length ? [`give ${q.name} ${p.has.at(-1)}`] : [])])];
  if (p.has.some((h) => FOOD.test(h))) all.push(`eat ${p.has.find((h) => FOOD.test(h))}`);
  return [...all, ...Object.keys(PLACES).filter((x) => x !== p.place && !(PLACES[x].home && PLACES[x].home !== p.id && !p.knows?.includes(PLACES[x].home))).map((x) => `go to ${x}`)];
}
function look(p) {
  if (p.walk) return [`You're walking to ${p.walk.to}.`];
  const L = [`You're at ${p.place}. ${PLACES[p.place].says}`];
  if (lanterns() && p.place === "the pond") L.push("Dozens of paper lanterns float on the water.");
  for (const a of art.filter((x) => x.place === p.place).slice(-3)) L.push(`On the wall: ${a.what}, by ${a.by}.`);
  for (const q of near(p)) L.push(`${q.name} is here${q.doing ? `, ${q.doing}` : ""}.`);
  if (!near(p).length) L.push("Nobody else is here.");
  return [...L, ...p.news.splice(0)];
}
/** Which of these do they mean? The one that shares most words, the newest first. -1 when none does. */
function best(things, words) {
  const w = new Set(plain(words).split(" ").filter((x) => x.length > 2)), score = (t) => plain(t).split(" ").filter((x) => x.length > 2 && !/^(?:the|with|and|painting|carving)$/.test(x) && w.has(x)).length + (/painting|carving/.exec(plain(t)) && w.has(/painting|carving/.exec(plain(t))[0]) ? 0.5 : 0);
  let at = -1, most = 0;
  things.forEach((t, i) => { const n = score(t); if (n && n >= most) { most = n; at = i; } });
  return at;
}
const no = (why) => ({ ok: false, why });
function act(p, b) {
  const raw = String(b.what ?? b.move?.name ?? "").trim(), t = plain(raw);
  const yes = (did, tells, doing = "", but) => { p.doing = doing; seen(p, `${p.name} ${tells}`, but); log("does", { who: p.id, place: p.place, what: did, because: b.because }); return { ok: true, did }; };
  if (b.move) return yes(`You do ${raw}.`, `does a little dance: ${raw}.`);
  if (/^(?:go|climb|get|crawl)(?: back)?(?: in| into| to)* bed\b|^(?:sleep|go to sleep)\b/.test(t) && !p.walk) { if (p.place !== `${p.name}'s cabin`) return no("your bed is in your own cabin"); return yes("You lie down in your own bed.", "goes to bed.", "lying in bed"); }
  const to = /^(?:go|walk|head|run|stroll|wander)(?: back| over| down| up)?(?: to| home)? ?(.*)$/.exec(t);
  if (to) {
    const want = to[1].replace(/^(?:to )?(?:(?:the|my|own) )*/, ""), place = !want || /^(?:home|cabin)\b/.test(want) ? `${p.name}'s cabin` : Object.keys(PLACES).find((x) => ` ${want} `.startsWith(` ${plain(x).replace(/^the /, "")} `));
    if (!place) return no(`there is no ${to[1]} here. You know ${Object.keys(PLACES).filter((x) => !PLACES[x].home || PLACES[x].home === p.id).join(", ")}`);
    if (p.place === place && !p.walk) return no("you're there already");
    seen(p, `${p.name} walks off toward ${place}.`); log("goes", { who: p.id, to: place, because: b.because });
    p.walk = { id: b.id, to: place, until: Date.now() + 2500 }; p.doing = "";
    return { ok: true, did: `You set off for ${place}.`, readyIn: 2500 };
  }
  if (p.walk) return no("you're still walking");
  const says = /^(?:say|tell|ask|whisper|call)(?: out)?(?: to)? ([^:,]+?)\s*[:,]\s*([^]+)$/i.exec(raw);
  if (says) {
    const q = near(p).find((x) => plain(says[1]).split(" ").includes(plain(x.name)));
    if (!q) return no(`${says[1]} isn't here`);
    q.heard = [...q.heard, { id: `said-${++sayings}`, from: p.name, fromId: p.id, says: says[2], at: Date.now() }].slice(-5);
    (p.knows ??= []).includes(q.id) || p.knows.push(q.id);
    log("says", { who: p.id, to: q.id, place: p.place, says: says[2], because: b.because });
    return { ok: true, did: `You say it to ${q.name}.` };
  }
  const give = /^give (.+)$/i.exec(raw);
  if (give) {
    const q = near(p).find((x) => plain(give[1]).includes(plain(x.name))), i = best(p.has, give[1]);
    if (!q) return no("they aren't here");
    if (i < 0) return no("you don't have that");
    const [thing] = p.has.splice(i, 1);
    q.has.push(thing); q.news.push(`${p.name} gives you ${thing}.`);
    return yes(`You give ${q.name} ${thing}.`, `gives ${q.name} ${thing}.`, "", q); // they were told already
  }
  if (/^(?:eat|have|drink)\b/.test(t)) { const i = p.has.findIndex((h) => FOOD.test(h)); if (i < 0) return no("you have nothing to eat"); const [f] = p.has.splice(i, 1); p.ate = Date.now(); return yes(`You finish ${f}.`, `eats ${f}.`, "eating"); }
  if (/^buy\b/.test(t)) {
    if (p.place !== "the bakery") return no("nothing is for sale here");
    const soup = /soup/.test(t), cost = soup ? 3 : 2;
    if (p.acorns < cost) return no(`it costs ${cost} acorns and you have ${p.acorns}`);
    p.acorns -= cost; p.has.push(soup ? "a bowl of soup" : "a warm bun");
    return yes(`You buy ${p.has.at(-1)} for ${cost} acorns.`, `buys ${p.has.at(-1)}.`);
  }
  if (/^pin\b/.test(t) && p.place === "the square") { const note = raw.replace(/^pin[^:]*:?\s*/i, "").slice(0, 200); board.push(`${note} (${p.name})`); return yes("You pin it to the board.", "pins a note to the board."); }
  if (/^read\b/.test(t) && p.place === "the square") return yes(`The board says: ${board.slice(-4).join(" / ")}`, "reads the notice board.", "reading the notice board");
  if (/^(?:paint|carve|draw)\b/.test(t)) {
    if (p.place !== "the workshop") return no("the paint and tools are at the workshop");
    const what = `${/^carve/.test(t) ? "a carving" : "a painting"} of ${raw.replace(/^(?:paint|carve|draw)\s*(?:a |the )?(?:picture|painting|something)?\s*(?:of|:)?\s*/i, "").slice(0, 100)}`;
    art.push({ place: p.place, by: p.name, what }); p.has.push(what);
    return yes(`You make ${what}. It's yours to keep or give, and a copy hangs on the wall.`, `makes ${what}.`, "working with paint on their hands");
  }
  if (/flowers?/.test(t) && p.place === "the hill") { p.has.push("a bunch of wild flowers"); return yes("You pick a bunch of wild flowers.", "picks wild flowers.", "picking flowers"); }
  if (/knead/.test(t) && p.place === "the bakery") { p.acorns += 4; return yes("You knead until your arms are heavy. The baker gives you 4 acorns.", "kneads dough with the baker.", "kneading dough"); }
  const words = (x) => plain(x).split(" ").filter((w) => !/^(?:the|a|an|at|on|in|some|old|for|bit|while)$/.test(w));
  const known = can(p).find((c) => { const k = words(c.split(/[:…]/)[0]); return k.length && (words(t).slice(0, k.length).join(" ") === k.join(" ") || (words(t).length > 1 && k.join(" ").startsWith(words(t).join(" ")))); });
  if (known) return yes(`You ${known}.`, `${known.replace(/^(\w+)/, (w) => (w === "fly" ? "flies" : `${w}s`))}.`, ({ sit: "sitting", lie: "lying in the grass", play: "playing the guitar", fly: "flying a kite", feed: "feeding the ducks", skip: "skipping stones", make: "making tea" })[known.split(" ")[0]] ?? "");
  if (/^(?:look|watch|listen|wait|stay|rest|think|see|enjoy|notice|smell)\b/.test(t)) { p.doing = ""; return { ok: true, did: raw }; }
  // Small free things need no list: hanging a picture, a wave, a hug, putting flowers in a mug.
  if (/^(?:hang|put|place|set|dance|wave|smile|nod|laugh|hug|hum|sing|sweep|clean|light|open|close|write|draw|warm|stretch|lie|sit|stand|sleep|nap|cook|boil|pour|water|hold|touch|show|clap|bow|spin|jump|lean|splash|catch|throw|collect|gather|help|cuddle|shake)\b/.test(t)) return yes(`${raw.replace(/\.$/, "")}: done.`, `does something: ${raw.slice(0, 120)}.`, /^(?:sit|lie|dance|sing|sweep|cook|sleep|nap)\b/.exec(t) ? `(${raw.slice(0, 60)})` : "");
  return no(`that can't be done here. You can: ${can(p).join(", ")}`);
}

// ─── what is in front of them, drawn ───
const painter = process.env.PAINTER ? await (async () => { const { chromium } = createRequire(import.meta.url)(process.env.PAINTER), page = await (await chromium.launch()).newPage({ viewport: { width: 512, height: 384 } }); return page; })() : null;
const shots = new Map();
let sayings = 0; // begins at 1 again with the village, as a town's own numbers can
let shot = 0, queue = Promise.resolve();
const figure = (q, x, y = 330) => `<g transform="translate(${x} ${y})">${/sitting|lying/.test(q.doing) ? '<g transform="translate(0 22)">' : "<g>"}<rect x="-13" y="-46" width="10" height="46" fill="#2b3350"/><rect x="3" y="-46" width="10" height="46" fill="#2b3350"/><path d="M-20 -46 L-15 -104 H15 L20 -46Z" fill="${q.coat}"/><circle cy="-122" r="17" fill="#e8bd98"/><path d="M-18 -122 a18 19 0 0 1 36 0 q-18 -14 -36 0" fill="${q.hair}"/><circle cx="-6" cy="-120" r="2"/><circle cx="6" cy="-120" r="2"/>${/kite/.test(q.doing) ? '<path d="M15 -90 L70 -210" stroke="#333"/><path d="M70 -240 L88 -212 L70 -184 L52 -212Z" fill="#d33"/>' : ""}${/guitar/.test(q.doing) ? '<ellipse cx="4" cy="-68" rx="18" ry="13" fill="#a5642a"/><rect x="16" y="-86" width="36" height="6" fill="#5d3413" transform="rotate(-25 16 -80)"/>' : ""}</g><text y="-150" text-anchor="middle" font-family="sans-serif" font-size="15" font-weight="700" fill="#fff" stroke="#000" stroke-width="3" paint-order="stroke">${q.name}</text></g>`;
function scene(p) {
  const h = hour(), night = dark(), inside = /cabin|bakery|workshop/.test(p.place), snow = /snow/.test(sky());
  const air = night ? "#16203f" : h < 8.5 ? "#f1b58c" : h > 16.5 ? "#e58a5a" : /grey|light/.test(sky()) ? "#b9c3cc" : "#8cc4ee", ground = snow ? "#eef3f6" : night ? "#24402c" : "#6da25a";
  const window = `<rect x="330" y="60" width="110" height="90" fill="${air}" stroke="#5a3b22" stroke-width="8"/>`;
  const back = {
    "the pond": `<ellipse cx="290" cy="270" rx="230" ry="60" fill="${night ? "#20406b" : "#5b9fc4"}"/><rect x="20" y="255" width="150" height="16" fill="#7a5230"/>${[230, 300, 365].map((x, i) => (lanterns() ? `<circle cx="${x + i * 9}" cy="${250 + i * 14}" r="13" fill="#ffb84d"/><circle cx="${x - 60}" cy="${275 - i * 5}" r="10" fill="#ff9340"/>` : `<g transform="translate(${x} ${255 + i * 10})"><ellipse rx="15" ry="8" fill="#f5f0e0"/><circle cx="13" cy="-9" r="6" fill="#2d6b43"/></g>`)).join("")}`,
    "the hill": `<path d="M0 300 Q256 170 512 300 V384 H0Z" fill="${ground}"/>${[90, 130, 170].map((x) => `<g><rect x="${x}" y="222" width="22" height="16" fill="#c9a27c"/><path d="M${x - 3} 222 h28 l-14 -12z" fill="#a03c2c"/></g>`).join("")}`,
    "the square": `<ellipse cx="150" cy="285" rx="75" ry="20" fill="#9aa3ab"/><rect x="138" y="220" width="24" height="60" fill="#aab3bb"/><path d="M150 215 q-28 20 -30 60 M150 215 q28 20 30 60" stroke="#9ed3ee" stroke-width="5" fill="none"/><rect x="350" y="280" width="120" height="10" fill="#7a5230"/><rect x="370" y="180" width="90" height="60" fill="#8b5e34"/><rect x="380" y="190" width="28" height="20" fill="#fff"/><rect x="418" y="195" width="28" height="26" fill="#ffe9a8"/>`,
    "the bakery": `<rect x="0" y="190" width="512" height="80" fill="#a06a3a"/>${[50, 95, 140, 185, 230].map((x) => `<ellipse cx="${x}" cy="182" rx="20" ry="12" fill="#d99a45"/>`).join("")}${window}`,
    "the workshop": `<rect x="40" y="70" width="90" height="120" fill="#f7f3e8" stroke="#7a5230" stroke-width="6"/><circle cx="85" cy="120" r="24" fill="${art.length ? "#d2553d" : "#f7f3e8"}"/><rect x="0" y="230" width="280" height="14" fill="#7a5230"/><rect x="170" y="200" width="16" height="30" fill="#3f7fc0"/><rect x="195" y="200" width="16" height="30" fill="#e0b52e"/>${window}`,
  }[p.place] ?? `<rect x="20" y="230" width="170" height="60" fill="#b7473f"/><rect x="20" y="215" width="50" height="22" fill="#fff"/><rect x="215" y="190" width="70" height="95" fill="#34373c"/>${window}`;
  const flakes = snow && /light/.test(sky()) && !inside ? Array.from({ length: 50 }, (_, i) => `<circle cx="${(i * 97) % 512}" cy="${(i * 61) % 384}" r="2.5" fill="#fff"/>`).join("") : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="384"><rect width="512" height="384" fill="${inside ? "#d8c3a0" : air}"/>${inside ? "" : night ? '<circle cx="430" cy="60" r="22" fill="#f4efcf"/>' : '<circle cx="430" cy="60" r="24" fill="#ffe37a"/>'}<rect y="${inside ? 285 : 240}" width="512" height="150" fill="${inside ? "#8a6543" : ground}"/>${back}${near(p).map((q, i) => figure(q, 256 + i * 90)).join("")}${flakes}</svg>`;
}
async function see(p, b) {
  if (b.again) { const o = shots.get(b.again); return o ? { ok: true, ...o } : { ok: false }; }
  if (!painter) return { ok: false };
  const svg = scene(p), key = `${p.id}|${svg}`;
  let jpeg = shots.get(key);
  if (!jpeg) {
    jpeg = await (queue = queue.catch(() => {}).then(async () => { await painter.setContent(`<body style="margin:0">${svg}`); return (await painter.screenshot({ type: "jpeg", quality: 80 })).toString("base64"); }));
    shots.set(key, jpeg);
  }
  const one = { id: `${p.id}-${++shot}`, place: p.place, walking: !!p.walk, turning: false, blocked: false, who: near(p).map((q) => q.name), names: Object.values(people).map((q) => q.name), jpeg };
  shots.set(one.id, one);
  for (const k of shots.keys()) if (shots.size > 400) shots.delete(k); else break;
  return { ok: true, ...one };
}

async function answer(b) {
  tick();
  const p = people[b.agent];
  if (!p) return null;
  if (b.op === "where") return { place: p.walk ? "" : p.place, moving: !!p.walk, places: Object.keys(PLACES), ...(p.walk ? { readyIn: Math.max(1, p.walk.until - Date.now()) } : {}), ...(p.finished ? { finished: p.finished } : {}),
    senses: { town: "village", weather: `${dark() ? "dark, " : ""}${sky()}`, near: near(p).map((q) => ({ id: q.id, name: q.name, ...(q.doing ? { doing: q.doing } : {}) })), ...(Date.now() - p.ate > 5 * 3600_000 ? { feels: ["hungry"] } : {}), ...(p.has.length ? { holding: p.has.slice(-6) } : {}), money: `${p.acorns} acorns` },
    ...(p.heard.length ? { heard: p.heard.filter((h) => Date.now() - h.at < 10 * 60_000).map(({ at: _, ...h }) => h) } : {}) };
  if (b.op === "look") { p.finished = null; return { sees: look(p), can: can(p) }; }
  if (b.op === "body") return { poses: ["standing", "arms up", "bow", "spin", "jump", "wave"] };
  if (b.op === "try" || b.op === "turn") return { ok: true };
  if (b.op === "see") return see(p, b);
  if (b.op === "do") {
    if (done.has(b.id)) return done.get(b.id);
    const r = act(p, b);
    if (!r.ok) log("refused", { who: p.id, what: b.what, why: r.why });
    done.set(b.id, r);
    return r;
  }
  return null;
}
createServer((q, r) => {
  let raw = "";
  q.on("data", (d) => { raw += d; }).on("end", async () => {
    let a = null;
    try { a = q.url === "/state" ? { people, shots: [...shots.values()].filter((s) => s?.id).slice(-1) } : await answer(JSON.parse(raw)); } catch (e) { log("broken", { error: String(e) }); }
    r.writeHead(a ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(a ?? { error: "what?" }));
  });
}).listen(Number(process.env.PORT), "127.0.0.1", () => log("opens", { day: start }));
