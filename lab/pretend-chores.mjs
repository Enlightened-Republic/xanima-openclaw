// labmoss in the part "ongoing": four small jobs in one turn, a few seconds each, then a look in their own memory and one line to say so.
// The memory tool is there because Claude Code on older versions of OpenClaw takes nothing in between two steps; then what they saw comes with it.
let step = 0, found = false;
const SWEEP = ["exec", { command: "sleep 3; echo swept" }], RECALL = ["brain_query", { query: "broom" }], JOBS = [SWEEP, SWEEP, SWEEP, SWEEP, RECALL];
export function play({ now, after, has }) {
  if (!/Do your chores/.test(now)) return { say: "Hm." };
  if (after === null) step = 0;
  const behind = !has("exec") && has("ToolSearch"); // Claude Code can keep the tools behind a search
  if (behind && !found) { found = true; return { tool: ["ToolSearch", { query: "select:mcp__openclaw__exec,mcp__openclaw__brain_query" }] }; }
  const job = JOBS[step++];
  return job ? { tool: behind ? [`mcp__openclaw__${job[0]}`, job[1]] : job } : { say: "The chores are done." };
}
