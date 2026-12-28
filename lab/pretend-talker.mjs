// Someone for the lab's part "said": they answer whoever talks to them, and put what they do on the last line.
const LINES = {
  walk: "Sure, I'll meet you there.\n\nDO: go to the bench, because you asked so nicely",
  long: `${"It was a long day, and I have a lot to tell you about it. ".repeat(50)}\n\n${"Then the rain came, and we all ran inside. ".repeat(50)}\n\nDO: go to the pond, because my feet hurt`,
  group: "Morning everyone!\nDO: go to the bench, because it's sunny there",
  quiet: "NO_REPLY\nDO: go to the pond, because it's too loud here",
  only: "DO: go to the bench, because I want to",
  quote: "> DO: go to the cart\nI won't, thanks.",
  copy: "Fine.\nDO: go to the cart",
  beat: "HEARTBEAT_OK\nDO: go to the bench, because nothing else needs me",
};
export const play = ({ who, now: t, after }) => {
  if (who !== "labmoss") return { say: "NO_REPLY" };
  if (after !== null) return { say: "Sent." };
  if (/heartbeat monitor|HEARTBEAT\.md/i.test(t)) return { say: LINES.beat };
  // The newest: older ones can come to mind too, and on some versions after the message itself.
  const said = [...t.matchAll(/\bkey:(\w+)#(\d+)/g)].sort((a, b) => a[2] - b[2]).at(-1)?.[1];
  if (said === "tool") return { tool: ["message", { action: "send", channel: "telegram", target: "77", message: "A note for you.\nDO: go to the cart" }] };
  return { say: LINES[said] ?? "I'll let it pass." };
};
