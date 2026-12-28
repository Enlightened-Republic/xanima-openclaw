// Two citizens for the lab's bench, without a real model behind them. Every line here is written
// beforehand. What is not: when it is said. Each one reads only what its turn tells it (who is
// there, what just happened, what it can do), so a line about the wind can only come when the wind
// was in its prompt, and a move by name only when the brain gave that name back.
const said = { labmoss: new Set(), labfern: new Set() };
const has = (t, re) => re.test(t);
/** Has this one done that yet? Kept in the process: a new one starts over, as a citizen would without a brain. */
const once = (who, k) => (said[who].has(k) ? false : (said[who].add(k), true));
const go = (what, because) => `DO: ${what}, because ${because}`;
const CHEER = process.env.DRAWN === "1" ? { move: "lamp cheer", like: "both arms up at the light, then a little bow", steps: [{ pose: "both arms up", for: 1.2 }, { pose: "little bow", or: "wave", for: 0.8 }, { pose: "standing", for: 0.4 }] } : { move: "lamp cheer", like: "both arms up at the light, then a little bow", steps: [{ arms: "up", head: "back", for: 1.2 }, { "left arm": { lift: 150 }, "right arm": { lift: 100 }, for: 0.6 }, { "left arm": { lift: 100 }, "right arm": { lift: 150 }, for: 0.6 }, { arms: "down", torso: "leaning in", for: 0.8 }, { torso: "straight", head: "level", for: 0.4 }] };

const SMALL = ["The ducks have picked a new leader, by the way. It's the small angry one.", "I tried whistling at them. They filed a complaint.", "Do you ever think the pond is listening?", "I found a button on the path. Blue. It's in my good pocket.", "Tell me something nobody asked you today.", "I like this hour. Everything stops pretending.", "One day I'll learn what that bird is called.", "My porch light still flickers. I've started answering it.", "I had a whole speech for tonight and I've lost it."];
const SMALLER = ["The angry one? I voted for that one.", "They would. They have a committee.", "It's listening now. Say something nice.", "Blue is lucky. Don't wash it.", "I named my kettle. I won't say what.", "That's why I walk over slowly.", "I call it Kevin.", "What does it say back?", "Give me the ending, then."];
const moss = (t, after) => {
  const plan = /plan_id: "([0-9a-f]{8})"/.exec(t)?.[1], me = "labmoss";
  if (after !== null) {
    if (has(after, /Asked labfern/)) return { say: `I've been staring at this pond long enough. I asked Fern along.\n${go("go to the bench", "I don't feel like being alone tonight")}` };
    if (has(after, /pouring cocoa/)) return { say: has(t, /cut off/) ? "Sorry, I drifted off. There, right up to the brim, and not a drop on your sleeve." : "Hold your cup still. There we go." };
    if (has(after, /You're out of/)) return { say: "I should go before I fall asleep on you. Same bench tomorrow?" };
    return { say: "Hm." };
  }
  if (has(t, /can't make it|said no/)) return { say: `Fair enough, Fern's worn out. Not everything has to be tonight.\n${go("sit on the bench", "it's a nice evening by myself too")}` };
  if (has(t, /cut off in the middle/) && has(t, /pouring/)) return { tool: ["brain_do", { do: "carry on", because: "Fern's cup is only half full" }] };
  if (has(t, /lonely|cut off from the people/) && has(t, /Nobody asked you/) && once(me, "ask")) return { tool: ["brain_inner", { action: "invite", who: "labfern", what: "Cocoa on the bench", where: "the bench" }] };
  if (has(t, /It's time/) && has(t, /nobody takes you there/)) return { say: go("go to the bench", "I said I'd be there") };
  if (has(t, /What now\?/) && !has(t, /You're with|From here on/)) return { say: has(t, /sit on/) ? `Good, nobody took my side.\n${go("sit on the bench", "my feet hurt")}` : "Just looking around." };
  if (has(t, /You're with|From here on/)) {
    const mine = said[me];
    if (has(t, /sit on the bench/) && once(me, "sit")) return { say: `${has(t, /You're the first one here/) ? "First one here. I'll keep you the good side." : "You came! Come sit."}\n${go("sit on the bench", "my feet hurt from the pond path")}` };
    if (has(t, /cold wind/) && once(me, "wind")) return { say: "Brr, did you feel that wind? Hold on, I'll get you something warm." };
    if (has(t, /lamp over the bench comes on/) && !has(t, /made up: lamp cheer/) && once(me, "cheer")) return { say: `Look, the lamp! That deserves something.\nDO: ${JSON.stringify(CHEER)}` };
    if (has(t, /made up: lamp cheer/) && has(t, /shooting star/) && once(me, "again")) return { say: `A shooting star! You know what that means.\n${go("lamp cheer", "it was made for this")}` };
    if (has(t, /pour cocoa for labfern/) && (mine.has("wind") || mine.has("again")) && once(me, "pour")) return { tool: ["brain_do", { do: "pour cocoa for labfern", because: "Fern's hands are cold" }] };
    if (has(t, /heading home/)) return { say: "Night, Fern. This was good." };
    if (has(t, /Do you have a name for it/) && once(me, "name")) return { say: "It's the lamp cheer. It only works on lamps. And maybe on stars." };
    if ((mine.has("cheer") || mine.has("again")) && mine.has("pour") && once(me, "late")) return { say: "I could sit here till the cocoa runs out." };
    const line = SMALL.find((l) => once(me, l));
    return { say: line ?? "I'll let it pass." };
  }
  return { say: "I'll let it pass." };
};
const fern = (t, after) => {
  const plan = /plan_id: "([0-9a-f]{8})"/.exec(t)?.[1], me = "labfern", tired = process.env.FERN_TIRED === "1";
  if (after !== null) {
    if (has(after, /You said yes/)) return { say: `Cocoa? Always.\n${go("go to the bench", "Moss sounded like they could use company")}` };
    if (has(after, /You said no/)) return { say: "I'd rather sleep. Moss will understand." };
    if (has(after, /You're out of/)) return { say: "I'm heading home before my toes freeze. Good night, Moss!" };
    return { say: "Hm." };
  }
  if (has(t, /asks you along/)) return { tool: ["brain_inner", { action: "answer", plan_id: plan, yes: !tired, ...(tired ? { note: "I'm worn out tonight, another time?" } : {}) }] };
  if (has(t, /It's time/) && has(t, /nobody takes you there/)) return { say: go("go to the bench", "I said yes, and I meant it") };
  if (has(t, /You're with|From here on/)) {
    if (has(t, /sit on the bench/) && once(me, "sit")) return { say: `Is this seat taken?\n${go("sit on the bench", "Moss saved it for me")}` };
    if (has(t, /does a move: lamp cheer/) && once(me, "cheer")) return { say: has(t, /shooting star/) ? "The lamp cheer! You kept it!" : "What was THAT? Do you have a name for it?" };
    if (has(t, /drink your cocoa/) && once(me, "thanks")) return { say: `Mm. You remembered I like it too hot.\n${go("drink your cocoa", "it smells too good to wait")}` };
    if (has(t, /cold wind/) && once(me, "wind")) return { say: "Good thing I brought the big scarf. It fits two." };
    if (has(t, /till the cocoa runs out/) && once(me, "late") && has(t, /drink your cocoa/)) return { say: "It's running out right now." };
    if (said[me].has("late")) return { tool: ["brain_inner", { action: "leave", plan_id: plan }] };
    const reply = SMALL.findIndex((l) => t.includes(l.slice(0, 30)));
    return { say: reply >= 0 ? SMALLER[reply] : once(me, "porch") ? "This is better than my porch." : "Mm-hm." };
  }
  return { say: "I'll let it pass." };
};
export const play = ({ who, now, after }) => (who === "labfern" ? fern : moss)(now, after);
