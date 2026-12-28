// Is a picture model good and fast enough to glance for an agent? It opens the town through
// worlds/ether-hollow-window.mjs, stands at a few fixed spots there, has the model glance at what is
// in front of it, and counts what it recognised. It reads the town and changes nothing in it.
//
//   node lab/glance-town.mjs --url http://127.0.0.1:11434/v1/chat/completions --model xanima-eyes
//        [--extra '{"max_tokens":300}'] [--key-env NAME] [--gap 1] [--embed <embedding model>]
//        [--playwright <folder>] [--chrome <path>] [--software] [--site <url>] [--port 8131] [--pics <folder>]
//
// --embed also times one short embedding every half second on the same server, before and during the
// glances. --pics keeps the pictures (default: a temp folder, removed at the end), and with pictures
// already there it doesn't open the town. Without --url it only takes the pictures.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PROMPT, plain, things } from "../src/glance-words.ts";
import { makeWindow } from "../worlds/ether-hollow-window.mjs";

const flag = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : d; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Where to stand (yaw 180 looks at the houses), and after each turn to the left what has to be recognised. Nothing that comes and goes. */
const SPOTS = [
  { name: "station", x: 9.84, z: 10, views: [{ "Channel 7B": /channel|7b/, door: /door/ }, { building: /building|house|wall|storefront/, window: /window/ }, { "bus stop": /bus|shelter|timetable/, tower: /tower|skyscraper|tall/ }] },
  { name: "cottage", x: -31.7, z: 12, views: [{ cabin: /cabin|log|wooden house|cottage/, mailbox: /mail ?box|letter ?box|post ?box/, window: /window/ }, { tree: /tree/, building: /building|house|structure/ }, { "arcade sign": /arcade/, "street lamp": /lamp|light|lantern/ }] },
  { name: "square", x: 0, z: 14, views: [{ studio: /studio|gion/, window: /window/ }, { "repair shop": /repair|tv\b|shop|store/, tree: /tree/ }, { stage: /stage|mural|mountain|painting/, "street lamp": /lamp|light|lantern/ }] },
  { name: "east", x: 53, z: 14, views: [{ ladder: /ladder/, "satellite dish": /dish|satellite/, signs: /sign|board/ }, { "clock tower": /clock/, "street sign": /cross st|street sign|sign/ }, { "price sign": /280|sweater|winter|poster|screen|\brc\b/, "street sign": /cross st|street sign|sign/ }] },
];
const keep = flag("pics"), dir = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "xanima-glance-"));
mkdirSync(dir, { recursive: true });
const people = (s, v) => join(dir, `${s.name}-${v}.json`);
const file = (s, v, n) => join(dir, `${s.name}-${v}-${n}.jpg`);

async function takePictures() {
  let at = SPOTS[0];
  const site = flag("site", "https://etherhollow.enlightenedrepublic.online").replace(/\/+$/, ""), port = Number(flag("port", 8131)), real = globalThis.fetch;
  // The window stands where the town says the body is. Here that is a spot of ours; nobody's body is moved.
  globalThis.fetch = async (u, o) => {
    const r = await real(u, o);
    if (String(u) !== `${site}/live/state.json` || !r.ok) return r;
    const s = await r.json();
    return new Response(JSON.stringify({ ...s, crew: { ...s.crew, tester: { x: at.x, z: at.z, yaw: 180, activity: "looking around" } } }), { headers: { "content-type": "application/json" } });
  };
  const lib = createRequire(pathToFileURL(resolve(flag("playwright", import.meta.dirname), "x.js")).href), pw = (() => { try { return lib("playwright-core"); } catch { return lib("playwright"); } })(), chrome = flag("chrome");
  const args = ["--mute-audio", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", ...(process.argv.includes("--software") ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] : [])];
  const w = makeWindow({ agent: "tester", port, site, every: 1, log: (m) => console.log(m), launch: () => pw.chromium.launch({ args, ...(chrome ? { executablePath: chrome } : process.platform === "win32" ? { channel: "msedge" } : {}) }) });
  await w.start();
  const ask = async (b) => (await real(`http://127.0.0.1:${port}/world`, { method: "POST", body: JSON.stringify({ agent: "tester", ...b }) })).json();
  const next = async (ok) => { for (const end = Date.now() + 300_000; Date.now() < end; await sleep(400)) { const s = await ask({ op: "see" }); if (s.ok && !s.turning && ok(s)) return s; } throw new Error("the town never came into view"); };
  try {
    for (const s of SPOTS) {
      at = s;
      let last = await next((p) => Math.hypot(p.position.x - s.x, p.position.z - s.z) < 0.5);
      for (let v = 0; v < s.views.length; v++) {
        if (v) { const old = last.facing; await ask({ op: "do", what: "turn left" }); last = await next((p) => p.facing !== old); }
        for (let n = 0; n < 3; n++) { if (n) { const id = last.id; last = await next((p) => p.id !== id); } writeFileSync(file(s, v, n), Buffer.from(last.jpeg, "base64")); }
        writeFileSync(people(s, v), JSON.stringify({ who: last.who, names: last.names.filter((n) => n !== "Tester") }));
      }
      console.log(`pictures taken: ${s.name}`);
    }
  } finally { await w.stop(); globalThis.fetch = real; }
}

const mid = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0, times = (a) => `middle ${Math.round(mid(a))} ms, slowest ${Math.round(Math.max(0, ...a))} ms (${a.length})`;
async function glance(url) {
  const model = flag("model"), key = flag("key-env") && process.env[flag("key-env")], extra = JSON.parse(flag("extra", "{}")), gap = Number(flag("gap", 1)) * 1000, embed = flag("embed");
  const took = { before: [], during: [] }; let phase = "before", on = !!embed;
  const embeds = (async () => { while (on) { const t = performance.now(); try { const r = await fetch(new URL("/api/embeddings", url), { method: "POST", body: JSON.stringify({ model: embed, prompt: `someone at the station ${t}` }), signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(String(r.status)); await r.arrayBuffer(); took[phase].push(performance.now() - t); } catch (e) { console.log(`embedding failed: ${e.message}`); } await sleep(500); } })();
  if (embed) await sleep(8000);
  phase = "during";
  let usable = 0, all = 0, found = 0, first = 0, looks = 0; const ms = [];
  for (const s of SPOTS) for (const [v, want] of s.views.entries()) {
    const t = performance.now(), c = existsSync(people(s, v)) ? JSON.parse(readFileSync(people(s, v), "utf8")) : {}; let text = "", why = ""; looks++;
    try {
      const r = await fetch(url, { method: "POST", signal: AbortSignal.timeout(60_000), headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ max_tokens: 500, ...extra, model, messages: [{ role: "user", content: [...[0, 1, 2].map((n) => ({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${readFileSync(file(s, v, n)).toString("base64")}` } })), { type: "text", text: PROMPT }] }] }) });
      if (r.ok) text = (await r.json()).choices?.[0]?.message?.content ?? ""; else why = `answered ${r.status}: ${(await r.text()).slice(0, 150)}`;
    } catch (e) { why = e.message; }
    const d = performance.now() - t; if (first) ms.push(d); else first = d;
    let a = null; try { a = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)); } catch { why ||= `not JSON: ${text.slice(0, 150)}`; }
    const kept = plain(a?.see ?? "", c), raw = (Array.isArray(a?.things) ? a.things : []).map((x) => ({ what: String(x?.what ?? ""), x: Number(x?.x) / 1000, y: Number(x?.y) / 1000 })), listed = things(raw, c).map((x) => x.what);
    if (kept) usable++;
    const said = `${kept} ${listed.join(" | ")}`.toLowerCase(), missed = Object.entries(want).filter(([, re]) => !re.test(said)).map(([k]) => k);
    all += Object.keys(want).length; found += Object.keys(want).length - missed.length;
    console.log(`${s.name} ${v}: ${Math.round(d)} ms, stop ${a?.stop ?? "-"}${missed.length ? `, missed ${missed.join(", ")}` : ""}:${c.who ? ` (can be there: ${c.who.join(", ") || "nobody"})` : ""}\n    said: ${a?.see ?? why}\n    kept: ${kept}\n    things said: ${raw.map((x) => x.what).join(", ")}\n    things kept: ${listed.join(", ")}`);
    await sleep(gap);
  }
  on = false; await embeds;
  console.log(`\n${model}: usable ${usable} of ${looks}, recognised ${found} of ${all}\nfirst glance ${Math.round(first)} ms, then ${times(ms)}`);
  if (embed) console.log(`embeddings before: ${times(took.before)}\nembeddings during: ${times(took.during)}`);
}

try {
  if (SPOTS.some((s) => s.views.some((_, v) => [0, 1, 2].some((n) => !existsSync(file(s, v, n)))))) await takePictures();
  if (flag("url")) await glance(flag("url"));
} finally { if (!keep) rmSync(dir, { recursive: true, force: true }); }
