// The tools an agent keeps reaching for stay in its hand.
//
// OpenClaw shows an agent a few tools and keeps the rest behind its tool search: finding one, reading
// how it works and calling it are three steps. Which brain tools are worth having right there differs
// from agent to agent, so it goes by what each one really uses (xanima-core's inner-habits). At most
// four, the rest stay where they were, and one that isn't used any more goes back there. OpenClaw fixes
// the tools of a conversation when it begins, so a change shows from the next one on, or after compaction.
//
// Only for agents with a body in a world (innerLife.selfWake.world). For everyone else nothing changes.
type Used = (agentId: string, name: string) => unknown;
interface Hand { tools: Map<string, ReadonlySet<string>>; used: Used | null }
// The host can load the plugin more than once in one process, and all of them serve the same agents.
const HAND = Symbol.for("xanima.toolsInHand");
const hand = (): Hand => { const g = globalThis as unknown as Record<symbol, Hand | undefined>; return (g[HAND] ??= { tools: new Map(), used: null }); };

export const setInHand = (agentId: string, names: readonly string[]): void => { hand().tools.set(agentId, new Set(names)); };
/** Who counts what they use. null: nobody has a world, so nothing is counted and nothing is in hand. */
export function onToolUsed(f: Used | null): void { hand().used = f; if (!f) hand().tools.clear(); }

type Result = { details?: { error?: unknown } };
type Tool = { name: string; execute: (...args: never[]) => Promise<unknown> };
/** The tool as this agent gets it: counted when it worked, and in full view when it is one of theirs. */
export function inHand<T extends Tool>(tool: T, agentOf: () => string | undefined): T & { catalogMode?: "direct-only" } {
  const a = agentOf(), execute = tool.execute as (...args: unknown[]) => Promise<unknown>;
  return {
    ...tool, ...(a && hand().tools.get(a)?.has(tool.name) ? { catalogMode: "direct-only" as const } : {}),
    async execute(...args: unknown[]) {
      const r = await execute(...args), who = agentOf();
      if (who && (r as Result | undefined)?.details?.error === undefined) void (async () => hand().used?.(who, tool.name))().catch(() => undefined);
      return r;
    },
  };
}
