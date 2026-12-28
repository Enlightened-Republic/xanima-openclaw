// Someone for the lab's parts "decide" and "habits", without a real model behind them: they say what they want to
// do, a few things in a row, and after that only answer when they are asked again.
let out = false;
const asked = (t) => [...t.matchAll(/Please do this: ([^\n]+)/g)].at(-1)?.[1];
export const play = ({ who, now: t, after }) => {
  if (who !== "labmoss") return { say: "I'll let it pass." };
  if (after !== null) return { say: "On my way." };
  if (/didn't go as you thought/.test(t)) return { say: "The pond it is, then.\nDO: go to the pond, because the cart is closed" };
  if (/That's done/.test(t) && /What now\?/.test(t)) return { say: "That was nice." };
  if (/Please check your brain/.test(t)) return { tool: ["brain_stats", {}] };
  const what = asked(t);
  if (what) return { tool: ["brain_do", { do: what, because: "I was asked nicely" }] };
  if (/Nobody asked you/.test(t) && !out) { out = true; return { say: "Evening.\nDO: go to the bench, then sit on the bench, then pour cocoa for yourself, then drink your cocoa, because it's cold out" }; }
  return { say: "I'll let it pass." };
};
