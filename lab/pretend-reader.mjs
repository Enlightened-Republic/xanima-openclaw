// labmoss in the part "words": looks around when asked, reads what is there, and saves what they think after it.
const save = (label) => ({ tool: ["brain_write", { type: "semantic", label, content: `${label}, that is what I think` }] });
export function play({ who, now, after }) {
  if (who !== "labmoss") return { say: "I'll let it pass." };
  if (after !== null) {
    if (/Around you\./.test(after)) return save(/a visitor's words/.test(after) ? "after the note" : "after looking around");
    return { say: "All right." };
  }
  if (/Please look around/.test(now)) return { tool: ["brain_do", {}] };
  if (/Nobody asked you/.test(now)) return save(/a visitor's words/.test(now) ? "a turn that began with the note" : "a turn that began without");
  return { say: "I'll let it pass." };
}
