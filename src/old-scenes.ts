// A picture they looked at is before them for as long as that turn runs. In the conversation that is kept it would be
// sent to the model again with every later turn, long after the place looked different. So there it is a few words.
//
// Only OpenClaw's own conversations: Claude Code keeps its own copy, which no plugin can change.

const PICTURE = "(You looked at a picture here. It isn't kept: brain_look shows you what is there now.)", PHOTO = "(You looked at this photo here. It isn't kept: brain_look with the same photo shows it again.)";

type Message = { content?: string | { type?: string }[]; [k: string]: unknown };
type Ctx = { agentId?: string; sessionKey?: string; toolName?: string } | undefined;
type On = (name: string, f: (e: { message?: Message; toolName?: string } | undefined, ctx: Ctx) => unknown) => void;

/** `has`: does this agent live in a world? */
export function registerOldScenes(api: { on: unknown }, has: (agentId: string) => boolean): void {
  (api.on as On).call(api, "tool_result_persist", (e, ctx) => {
    const m = e?.message, agentId = ctx?.agentId ?? /^agent:([^:]+):/.exec(ctx?.sessionKey ?? "")?.[1] ?? "";
    if ((ctx?.toolName ?? e?.toolName) !== "brain_look" || !Array.isArray(m?.content) || !m.content.some((p) => p?.type === "image") || !has(agentId)) return;
    const kept = m.content.some((p) => p?.type === "text" && /^This is the photo\b/.test((p as { text?: string }).text ?? "")) ? PHOTO : PICTURE;
    return { message: { ...m, content: m.content.map((p) => (p?.type === "image" ? { type: "text", text: kept } : p)) } };
  });
}
