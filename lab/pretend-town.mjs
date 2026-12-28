// A pretend phone service and a pretend feed for the lab, on localhost.
//
//   PORT=… node pretend-town.mjs serve       the service: /alerts (needs the lab token), /feed, /send, /post, /open, /seen
//   TOWN=… node pretend-town.mjs open        what a citizen runs to look at their phone. Who they are is the folder they are in.
//   MAIL=… node pretend-town.mjs mail       the same for their mailbox: read every new letter and put it away.
//
//   /phones is the other format, the way a service with a phone for everybody answers: POST only, one key
//   for every phone, a time in place of a count, and a mark for each chat that differs from phone to phone.
//
// This is the smallest thing that speaks the alert format; a real phone service replaces it.
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { appendFileSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { basename, join } from "node:path";

const post = (path, body) => fetch(`${process.env.TOWN}${path}`, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json());

if (process.argv[2] === "open") {
  console.log(JSON.stringify(await post("/open", { who: basename(process.cwd()) })));
} else if (process.argv[2] === "mail") {
  const who = basename(process.cwd()), box = join(process.env.MAIL, who), letters = readdirSync(join(box, "in"));
  mkdirSync(join(box, "read"), { recursive: true });
  for (const l of letters) { renameSync(join(box, "in", l), join(box, "read", l)); appendFileSync(join(process.env.MAIL, "opened.log"), `${who} ${l}\n`); }
  console.log(JSON.stringify({ read: letters.length }));
} else {
  const chats = new Map(), posts = [], seen = [], read = {};
  let asked = 0, chatty = false, at = 0;
  const send = ({ chat, kind = "text", members, from, as = "citizen" }) => { const c = chats.get(chat) ?? { kind, members, texts: [] }; c.texts.push({ from, as, at: at = Math.max(Date.now(), at + 1) }); chats.set(chat, c); };
  const got = (c, who) => c.texts.filter((t) => t.from !== who);
  createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; }).on("end", () => {
      const b = raw ? JSON.parse(raw) : {}, say = (o, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
      if (req.url === "/alerts") {
        if (req.headers.authorization !== "Bearer lab-phone") return say({ error: "no" }, 401);
        asked++;
        return say({ alerts: [...chats].flatMap(([chat, c]) => c.members.filter((m) => got(c, m).length > (read[`${m} ${chat}`] ?? 0)).map((to) => ({ to, chat, kind: c.kind, from: got(c, to).at(-1).as, count: got(c, to).length }))) });
      }
      if (req.url === "/phones") {
        if (req.method !== "POST") return say({ error: "This line is not in service." }, 404);
        if (req.headers.authorization !== "Bearer lab-phone") return say({ error: "This line is not in service." }, 401);
        asked++;
        const phones = [...new Set([...chats.values()].flatMap((c) => c.members))].map((who) => ({ who, chats: [...chats].filter(([, c]) => c.members.includes(who)).flatMap(([chat, c]) => {
          const un = got(c, who).slice(read[`${who} ${chat}`] ?? 0);
          return un.length ? [{ chat: createHash("sha256").update(`${who}:${chat}`).digest("hex").slice(0, 10), group: c.kind === "group", from: un.some((t) => t.as === "owner") ? "mayor" : "citizen", unread: un.length, n: un.at(-1).at }] : [];
        }) })).filter((p) => p.chats.length).map((p) => ({ who: p.who, n: Math.max(...p.chats.map((c) => c.n)), unread: p.chats.reduce((s, c) => s + c.unread, 0), chats: p.chats }));
        return say({ phones });
      }
      if (req.url === "/feed") { asked++; return say({ posts }); }
      if (req.url === "/send") { send(b); return say({}); }
      if (req.url === "/post") { posts.unshift({ id: String(posts.length), author: b.author, at: new Date().toISOString(), body: b.body, replies: [] }); return say({}); }
      if (req.url === "/chatty") { chatty = b.on; return say({}); }
      if (req.url === "/seen") return say({ asked, seen, chats: Object.fromEntries([...chats].map(([k, c]) => [k, c.texts.length])) });
      if (req.url === "/open") {
        let n = 0;
        for (const [chat, c] of chats) {
          if (!c.members.includes(b.who)) continue;
          const all = got(c, b.who).length, unread = all - (read[`${b.who} ${chat}`] ?? 0);
          if (!unread) continue;
          n += unread; read[`${b.who} ${chat}`] = all;
          seen.push({ who: b.who, chat, at: Date.now() });
          if (chatty && c.kind === "text") send({ chat, from: b.who }); // always writes back: the pair that never stops
        }
        return say({ opened: n });
      }
      say({ error: "not here" }, 404);
    });
  }).listen(Number(process.env.PORT), "127.0.0.1");
}
