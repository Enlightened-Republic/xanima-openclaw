// labmoss in the part "eyes": looks at what caught their eye, turns to the thing they saw, and opens a picture they made.
// Says how many real pictures came back with each look (the tool's answer in words is not enough).
import { existsSync, readFileSync } from "node:fs";

const did = new Set();
export function play({ now, after, pictures }) {
  if (after !== null) {
    if (/haven't seen|can't turn|broken|isn't/.test(after)) return { say: `It didn't work: ${after.slice(0, 200)}` };
    return { say: `I looked, and ${pictures} real picture${pictures === 1 ? "" : "s"} came: ${after.split("\n")[0].slice(0, 120)}` };
  }
  if (/Something caught your eye/.test(now) && !did.has("front")) { did.add("front"); return { tool: ["brain_look", {}] }; }
  if (/look at the cart/i.test(now)) return { tool: ["brain_look", { at: "the red cart" }] };
  if (/look at your fox/i.test(now)) return { tool: ["brain_look", { picture: "fox.png" }] };
  return { say: "Just looking around." };
}
const told = () => (process.env.GLANCE_SAYS && existsSync(process.env.GLANCE_SAYS) ? readFileSync(process.env.GLANCE_SAYS, "utf8") : null);
/** The small model that glances. Like a real one it can wrap its answer in words. What it sees can stand in the file GLANCE_SAYS, and then it is nothing to stop for. */
export const glance = () => `Sure! ${JSON.stringify({ see: told() ?? "A red cart stands next to a tall blue house.", things: [{ what: "the red cart", x: 250, y: 500 }, { what: "a blue house", x: 800, y: 450 }], stop: told() ? 2 : 8 })}`;
