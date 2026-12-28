// A model that costs nothing: an OpenAI-compatible server that answers from a few canned lines.
// labmoss acts, labfern lets things pass, whoever is woken by their phone runs the command they
// were given to look at it, whoever is asked along says yes, whoever is told "Set this: {…}" makes that trigger, and every request is written to MODEL_LOG.
// MODEL_MODE=broken refuses every request; MODEL_MODE=slow takes 20 seconds to answer, and so does
// "take your time" in what it is asked, for 8 seconds.
// PLAY=<file> lets that file's `play` answer instead (see pretend-citizens.mjs). GET /hang?who=…&secs=…
// makes the next answer after a tool call of theirs take that long, for cutting a turn off in the middle.
// SPY=<word> marks every request that has that word anywhere in it.
// THINK is how long each answer takes, in ms. TYPE=<ms> hands an answer over a few words at a time, that far apart.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { glance } from "./pretend-eyes.mjs";
import { visitor } from "./pretend-visit.mjs";

const text = (m) => (typeof m?.content === "string" ? m.content : (m?.content ?? []).map((p) => p.text ?? "").join("\n"));
const TYPE = Number(process.env.TYPE ?? 0), typed = (say) => (TYPE ? (say.match(/(?:\S+\s*){1,4}|\s+/g) ?? [say]) : [say]);
let n = 0;
const outs = {}, hang = {};
const play = process.env.PLAY ? (await import(pathToFileURL(process.env.PLAY).href)).play : null;
createServer((req, res) => {
  let raw = "", claude = null, shown = 0, read = "";
  if (req.url.startsWith("/hang")) { const q = new URL(req.url, "http://x").searchParams; hang[q.get("who")] = Number(q.get("secs")); return res.end("ok"); }
  req.on("data", (d) => { raw += d; }).on("end", async () => {
    const whole = raw; // as it was sent, before it is put in one shape below
    const sent = raw; // Claude Code can put what OpenClaw adds to a turn somewhere else than in the message
    // The same few lines through Claude Code: `claude` with ANTHROPIC_BASE_URL set to this server.
    if (req.url.includes("/v1/messages") && !req.url.includes("count_tokens")) {
      shown = raw.match(/"type":"image"/g)?.length ?? 0;
      const b = JSON.parse(raw), str = (c) => (typeof c === "string" ? c : (c ?? []).map((x) => x.text ?? "").join("\n"));
      claude = b.tools?.map((t) => t.name) ?? [];
      read = b.messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((x) => x.text ?? (Array.isArray(x.content) ? x.content.map((y) => y.text ?? "").join("\n") : typeof x.content === "string" ? x.content : "")).join("\n"))).join("\n"); // Claude Code brings what a plugin adds in messages of its own
      raw = JSON.stringify({ tools: claude.map((name) => ({ function: { name: name.replace(/^mcp__openclaw__/, "") } })), messages: [{ role: "system", content: str(b.system) }, ...b.messages.filter((m) => m.role !== "system").flatMap((m) => {
        const c = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
        const used = c.filter((x) => x.type === "tool_use"), back = c.filter((x) => x.type === "tool_result"), said = c.filter((x) => x.type === "text");
        return [...back.map((x) => ({ role: "tool", content: str(x.content) })), ...(back.length || (!said.length && !used.length) ? [] : [{ role: m.role, content: str(said), ...(used.length ? { tool_calls: used } : {}) }])];
      })] });
    } else if (!req.url.includes("chat/completions")) { res.setHeader("content-type", "application/json"); return res.end('{"object":"list","data":[{"id":"pretend","object":"model"}]}'); }
    const real = raw.match(/data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]{200}|"media_type":"image\/(?:png|jpeg)","data":"[A-Za-z0-9+/]{200}/g)?.length ?? 0; // pictures, not words about them
    if (!claude && JSON.parse(raw).model === "pretend-glance") { appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who: "glance", pictures: real }) + "\n"); res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({ choices: [{ message: { content: glance() } }] })); }
    const body = JSON.parse(raw), all = body.messages.map(text).join("\n"), asked = body.messages.filter((m) => m.role === "user").map(text).filter((t) => !t.startsWith("OpenClaw runtime context")); // that part can quote an older, interrupted wake
    const now = body.messages.slice(body.messages.findLastIndex((m) => m.role === "assistant" && !m.tool_calls?.length) + 1).filter((m) => m.role === "user").map(text); // this turn only
    const who = /ws[\\/]+(labmoss|labfern)/.exec(all)?.[1] ?? "labmoss"; // whose workspace: both names can come up in a talk
    const away = all.includes("You are on a visit. It is a place apart"), spied = !!process.env.SPY && whole.includes(process.env.SPY);
    if (away) appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who: "visitor", tools: (body.tools ?? []).map((t) => t.function.name), all: whole }) + "\n");
    const aside = !away && claude && !claude.length; // OpenClaw asks for a title or a recap on the side
    if (aside && spied) appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who: "aside", spied }) + "\n");
    if (!aside && !away) appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who, ...(spied ? { spied } : {}), ...(/Nobody reads that line/.test(all) ? { hint: true } : {}), ...(/leave it out and use brain_do/.test(sent) ? { web: true } : {}), ...(/After your last answer here you did this/.test(sent) ? { told: true } : {}), home: /\[Back from your visit\][^\n\\]*/.exec(whole)?.[0], front: [...(read || all).matchAll(/\[(?:This is before your eyes right now|Your eyes are open)[^\]]*\]\n[^\n]*(?:\nBefore that you saw:(?:\n- [^\n]*)+)?/g)].at(-1)?.[0], noticed: [...(read || all).matchAll(/Before your eyes now[^\]]*\]/g)].map((x) => x[0]), own: asked.some((t) => t.includes("Nobody asked you for anything")), leftOff: /\[BRAIN: where you left off\][^]*?still matters to you\./.exec(now.join("\n"))?.[0], prompt: asked.findLast((t) => t.includes("Nobody asked you for anything") || t.includes("You haven't read it yet")) ?? asked.at(-1), tools: (body.tools ?? []).map((t) => t.function.name) }) + "\n");
    if (process.env.MODEL_MODE === "broken") { res.statusCode = 400; return res.end('{"error":{"message":"pretend outage","type":"invalid_request_error"}}'); }
    if (process.env.MODEL_MODE === "slow" && !aside) await new Promise((r) => setTimeout(r, 20_000));
    if (!aside && process.env.THINK) await new Promise((r) => setTimeout(r, Number(process.env.THINK)));
    if (!aside && /take your time/i.test(now.join("\n"))) await new Promise((r) => setTimeout(r, 8000));
    // Woken by a text or an @: look first, then say so.
    const last = body.messages.at(-1), call = body.messages.findLastIndex((m) => m.role === "user" && text(m).includes("You haven't read it yet"));
    const look = !aside && call >= 0 && body.messages.slice(call + 1).every((m) => m.role === "user") ? /`([^`]+)`/.exec(text(body.messages[call]))?.[1].replace(/\\+"/g, '"') : null; // a wake that was cut off comes back quoted, with backslashes
    const has = (name) => (body.tools ?? []).some((t) => t.function.name === name);
    // Asked along: say yes with the tool. Out with someone: chat, and after a few lines labfern goes home.
    const ask = !aside && /asks you along[^]*?plan_id: "([0-9a-f]{8})"/.exec(now.join("\n"))?.[1], out = !aside && /You're with|From here on you're together/.test(now.join("\n")) && /plan_id: "([0-9a-f]{8})"/.exec(now.join("\n"))?.[1];
    if (out && last?.role === "user") outs[who] = (outs[who] ?? 0) + 1;
    const going = out && who === "labfern" && outs[who] >= Number(process.env.LEAVE_AFTER ?? 6);
    const act = last?.role !== "user" && last?.role !== "assistant" ? null : ask ? { action: "answer", plan_id: ask, yes: true } : going ? { action: "leave", plan_id: out } : null;
    const set = look || last?.role === "tool" ? null : act ? JSON.stringify(act) : now.map((t) => /Set this: (\{.*\})\s*(?:\n\nRuntime: .*)?$/.exec(t)?.[1]).find(Boolean);
    // A picture from a tool can come behind it, in a message of its own.
    const back = body.messages.slice(body.messages.findLastIndex((m) => m.role === "assistant") + 1), tool_ = last?.role === "tool" ? last : real ? back.findLast((m) => m.role === "tool") : null;
    const acted = away ? null : !aside && play?.({ who, now: now.join("\n"), after: tool_ ? text(tool_) : null, pictures: shown || real, has });
    if (!aside && last?.role === "tool" && hang[who]) { const s = hang[who]; hang[who] = 0; await new Promise((r) => setTimeout(r, s * 1000)); }
    const named = (name, args) => (has(name) || name.startsWith("mcp__") ? { name, arguments: JSON.stringify(args) } : { name: "dispatch_action", arguments: JSON.stringify({ id: name, args }) }); // 2026.11 keeps plugin tools behind its tool search
    const gone = away ? visitor() : null;
    const tool = gone ? gone.tool ?? null : acted ? (acted.tool ? named(...acted.tool) : null) : look ? { name: "exec", arguments: JSON.stringify({ command: look }) } : !set ? null
      : has("brain_inner") ? { name: "brain_inner", arguments: set }
      : { name: "dispatch_action", arguments: JSON.stringify({ id: "brain_inner", args: JSON.parse(set) }) };
    const beat = !aside && !set && now.some((t) => /heartbeat/i.test(t)) && !now.some((t) => /Nobody asked you|You haven't read it yet/.test(t));
    const say = gone ? (gone.say ?? "") : acted ? (acted.say ?? "") : aside ? "A quiet day." : beat ? "Half the gate is painted, and the left side is next." : last?.role === "tool" ? (ask ? "Yes, see you there." : going ? "Right, I'm heading home. Good night!" : "I read it and wrote back.") : out ? `${who} says line ${outs[who]}.` : who === "labfern" ? "I'll let it pass." : ["I'm going over to Rowan's porch to see how the paint turned out.", "I'll look through that box of old records for a while.", "I've started sketching a sign for the gate."][n++ % 3];
    if (play && !aside && !away) appendFileSync(process.env.MODEL_LOG, JSON.stringify({ at: Date.now(), who, answer: say, ...(tool ? { tool } : {}) }) + "\n");
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (claude) {
      const ev = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`), usage = { input_tokens: 1, output_tokens: 1 };
      ev("message_start", { message: { id: `m${n++}`, type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [], stop_reason: null, stop_sequence: null, usage } });
      ev("content_block_start", { index: 0, content_block: tool ? { type: "tool_use", id: `toolu_${n++}`, name: claude.find((t) => t.endsWith(`__${tool.name}`)) ?? tool.name, input: {} } : { type: "text", text: "" } });
      if (tool) ev("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: tool.arguments } });
      else for (const t of typed(say)) { ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: t } }); if (TYPE) await new Promise((r) => setTimeout(r, TYPE)); }
      ev("content_block_stop", { index: 0 });
      ev("message_delta", { delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null }, usage });
      ev("message_stop", {});
      return res.end();
    }
    const chunk = (o) => res.write(`data: ${JSON.stringify({ id: "p", object: "chat.completion.chunk", created: 1, model: "pretend", ...o })}\n\n`);
    if (tool) chunk({ choices: [{ index: 0, delta: { role: "assistant", tool_calls: [{ index: 0, id: `look${n++}`, type: "function", function: tool }] }, finish_reason: null }] });
    else for (const t of typed(say)) { chunk({ choices: [{ index: 0, delta: { role: "assistant", content: t }, finish_reason: null }] }); if (TYPE) await new Promise((r) => setTimeout(r, TYPE)); }
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: tool ? "tool_calls" : "stop" }] });
    chunk({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    res.end("data: [DONE]\n\n");
  });
}).listen(Number(process.env.PORT), "127.0.0.1");
