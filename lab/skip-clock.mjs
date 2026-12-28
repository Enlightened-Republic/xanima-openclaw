// A clock that can jump, for a lab that wants days without waiting for them. Loaded with node --import.
// SKIP_CLOCK is a file with the milliseconds to add. Timers stay real: only what asks for the time or date sees it.
// OpenClaw itself keeps the real time, or its own locks run out at every jump: there it is only globalThis.labDate, which
// the lab's copy of the plugin uses. With SKIP_CLOCK_ALL=1 it is the clock of the whole program.
import { readFileSync } from "node:fs";
const Real = Date, file = process.env.SKIP_CLOCK;
let add = 0;
const read = () => { try { add = Number(readFileSync(file, "utf8")) || add; } catch { /* the last one stays */ } };
if (file) {
  read();
  setInterval(read, 50).unref();
  const now = () => Real.now() + add;
  const Lab = globalThis.labDate = new Proxy(Real, {
    construct: (T, a, N) => Reflect.construct(T, a.length ? a : [now()], N === Lab ? T : N),
    apply: () => new Real(now()).toString(),
    get: (T, k) => (k === "now" ? now : Reflect.get(T, k)),
  });
  if (process.env.SKIP_CLOCK_ALL === "1") globalThis.Date = Lab;
}
