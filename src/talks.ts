// Talking to someone moves the bond, with nothing to file. This side only reports what the host
// itself vouches for: a message one agent sent another with sessions_send, where OpenClaw stamps the
// turn with the session it came from. A display name in a chat is never proof of who is speaking.
// (The owner is told apart by commands.ownerAllowFrom, and the brain keeps those talks by itself.)

import * as core from "xanima-core";
import type { HostApi } from "./self-wake.js";

export interface Talked { who: string; they?: string; me?: string; id?: string }
type Provenance = { kind?: string; sourceTool?: string; sourceSessionKey?: string; sourceRole?: string } | null | undefined;
type Ctx = { sessionKey?: string; runId?: string; inputProvenance?: Provenance } | undefined;

/** Which agent sent this turn, or "" when the host doesn't say so. */
export function sentBy(p: Provenance): string {
  if (p?.kind !== "inter_session" || p.sourceTool !== "sessions_send" || p.sourceRole) return "";
  return /^agent:([^:]+):/.exec(p.sourceSessionKey ?? "")?.[1] ?? "";
}
/** What they wrote, without the lines the host puts above it. */
export const sentWords = (prompt: string): string => prompt.replace(/^\[Inter-session message\][^\n]*\n(?:This content was routed by OpenClaw[^\n]*\n?)?/, "").trim();

const OPEN = 200;

export function registerTalks(api: HostApi, o: {
  agents: () => string[]; isOn: (agentId: string) => boolean; resolveAgentId: (ctx: { agentId?: string; sessionKey?: string } | undefined) => string;
  nameOf?: (agentId: string) => string | undefined; talked: (agentId: string, t: Talked) => unknown; log: { debug?(m: string): void };
}): void {
  const open = new Map<string, { from: string; they: string; id?: string; me?: string }>();
  const name = (a: string) => o.nameOf?.(a)?.trim() || a.replace(/^\p{L}/u, (x) => x.toUpperCase());
  const tell = async (a: string, t: Talked) => { try { if (o.agents().includes(a) && o.isOn(a)) await o.talked(a, t); } catch (err) { o.log.debug?.(`[xanima] a talk was not kept: ${String(err).slice(0, 200)}`); } };

  api.on("before_prompt_build", (e: { prompt?: string } | undefined, ctx: Ctx) => {
    const s = ctx?.sessionKey ?? "", a = o.resolveAgentId(ctx), from = sentBy(ctx?.inputProvenance), they = from ? sentWords(e?.prompt ?? "") : "";
    open.delete(s);
    if (!s || !they || from === a || !o.agents().includes(from)) return;
    open.set(s, { from, they: they.slice(0, 2000), ...(ctx?.runId ? { id: ctx.runId } : {}) });
    if (open.size > OPEN) open.delete(open.keys().next().value!);
  });
  api.on("llm_output", (e: { assistantTexts?: string[] } | undefined, ctx: Ctx) => {
    const t = open.get(ctx?.sessionKey ?? ""), me = (e?.assistantTexts ?? []).join("\n").trim();
    if (t && me && !core.isSilentReplyText(me)) t.me = me.slice(0, 2000);
  });
  api.on("agent_end", async (_e: unknown, ctx: Ctx) => {
    const s = ctx?.sessionKey ?? "", t = open.get(s), a = o.resolveAgentId(ctx);
    if (!t) return;
    open.delete(s);
    // The sender said it too. Whether they heard the answer isn't known here, so that isn't claimed.
    await Promise.all([
      tell(a, { who: name(t.from), they: t.they, ...(t.me ? { me: t.me } : {}), ...(t.id ? { id: `run:${t.id}` } : {}) }),
      tell(t.from, { who: name(a), me: t.they, ...(t.id ? { id: `run:${t.id}` } : {}) }),
    ]);
  });
}
