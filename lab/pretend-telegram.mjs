// A pretend Telegram for the lab's part "said", on localhost: it hands over messages, and remembers every text
// anyone would have seen, live previews and edits included. POST /push {chat, text} and GET /shown are the lab's.
import { createServer } from "node:http";

let id = 0, msg = 100;
const waiting = [], shown = [], wake = new Set();
const me = { id: 999, is_bot: true, first_name: "Moss", username: "lab_moss_bot", can_join_groups: true, can_read_all_group_messages: true };
const chatOf = (n) => (Number(n) < 0 ? { id: Number(n), type: "supergroup", title: "Pond talk" } : { id: Number(n), type: "private", first_name: "Wren" });
const fields = (raw, type) => { try { return /json/.test(type ?? "") ? JSON.parse(raw || "{}") : /urlencoded/.test(type ?? "") ? Object.fromEntries(new URLSearchParams(raw)) : { raw }; } catch { return { raw }; } };
createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => { raw += d; }).on("end", async () => {
    const out = (o) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(o)); };
    if (req.url === "/shown") return out(shown);
    const b = fields(raw, req.headers["content-type"]);
    if (req.url === "/push") {
      waiting.push({ update_id: ++id, message: { message_id: ++msg, date: Math.floor(Date.now() / 1000), chat: chatOf(b.chat), from: { id: 77, is_bot: false, first_name: "Wren", username: "wren" }, text: b.text } });
      for (const w of wake) w();
      return out({ ok: true });
    }
    const m = req.url.split("?")[0].split("/").at(-1), q = { ...Object.fromEntries(new URL(req.url, "http://x").searchParams), ...b };
    if (m === "getMe") return out({ ok: true, result: me });
    if (m === "getUpdates") {
      const fresh = () => waiting.filter((u) => u.update_id >= Number(q.offset ?? 0));
      if (!fresh().length) await new Promise((r) => { const done = () => { wake.delete(done); r(); }; wake.add(done); setTimeout(done, Math.min(Number(q.timeout ?? 0), 5) * 1000); });
      return out({ ok: true, result: fresh() });
    }
    if (/^(send|edit)/.test(m) && m !== "sendChatAction") {
      shown.push({ at: Date.now(), how: m, chat: Number(q.chat_id), text: q.text ?? q.caption ?? JSON.stringify(q) });
      return out({ ok: true, result: { message_id: Number(q.message_id) || ++msg, date: Math.floor(Date.now() / 1000), chat: chatOf(q.chat_id ?? 77), from: me, text: q.text ?? "" } });
    }
    if (m === "getChat") return out({ ok: true, result: chatOf(q.chat_id) });
    if (m === "getWebhookInfo") return out({ ok: true, result: { url: "", has_custom_certificate: false, pending_update_count: 0 } });
    return out({ ok: true, result: /^get/.test(m) ? [] : true });
  });
}).listen(Number(process.env.PORT), "127.0.0.1");
