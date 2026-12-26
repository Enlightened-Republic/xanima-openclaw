// A model that costs nothing: an OpenAI-compatible server that answers from a few canned lines.
// labmoss acts, labfern lets things pass, and every request is written to MODEL_LOG.
// MODEL_MODE=broken refuses every request; MODEL_MODE=slow takes 20 seconds to answer.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";

const text = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("\n"));
let n = 0;
createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => { raw += d; }).on("end", async () => {
    if (!req.url.includes("chat/completions")) { res.setHeader("content-type", "application/json"); return res.end('{"object":"list","data":[{"id":"pretend","object":"model"}]}'); }
    const body = JSON.parse(raw), all = body.messages.map(text).join("\n"), asked = body.messages.filter((m) => m.role === "user").map(text);
    const who = /labfern/.test(all) ? "labfern" : "labmoss";
    appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who, own: asked.some((t) => t.includes("Nobody asked you for anything")), prompt: asked.findLast((t) => t.includes("Nobody asked you for anything")) ?? asked.at(-1), tools: (body.tools ?? []).map((t) => t.function.name) }) + "\n");
    if (process.env.MODEL_MODE === "broken") { res.statusCode = 400; return res.end('{"error":{"message":"pretend outage","type":"invalid_request_error"}}'); }
    if (process.env.MODEL_MODE === "slow") await new Promise((r) => setTimeout(r, 20_000));
    const say = who === "labfern" ? "I'll let it pass." : ["I'm going over to Rowan's porch to see how the paint turned out.", "I'll look through that box of old records for a while.", "I've started sketching a sign for the gate."][n++ % 3];
    res.writeHead(200, { "content-type": "text/event-stream" });
    const chunk = (o) => res.write(`data: ${JSON.stringify({ id: "p", object: "chat.completion.chunk", created: 1, model: "pretend", ...o })}\n\n`);
    chunk({ choices: [{ index: 0, delta: { role: "assistant", content: say }, finish_reason: null }] });
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] });
    chunk({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    res.end("data: [DONE]\n\n");
  });
}).listen(Number(process.env.PORT), "127.0.0.1");
