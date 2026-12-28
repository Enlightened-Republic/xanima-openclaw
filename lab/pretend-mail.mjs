// labmoss in the part "commands": reads letters with a script that doesn't show where it goes, and saves what they think after it.
const save = (label) => ({ tool: ["brain_write", { type: "semantic", label, content: `${label}, that is what I think` }] });
export function play({ now, after }) {
  if (after !== null) {
    if (/Written/.test(after)) return { say: "All right." };
    if (/A LETTER/.test(after)) return save("after a letter");
    if (/the weather/.test(after)) return save("after the weather");
    return { say: "All right." };
  }
  if (/Exec completed[^]*A LATE ONE/.test(now)) return save("after a late letter");
  if (/check the weather/i.test(now)) return { tool: ["exec", { command: "node weather.mjs" }] };
  if (/read your mail/i.test(now)) return { tool: ["exec", { command: "node mail.mjs" }] };
  if (/wait for the mail/i.test(now)) return { tool: ["exec", { command: "node late.mjs", yieldMs: 500 }] };
  return { say: "All right." };
}
