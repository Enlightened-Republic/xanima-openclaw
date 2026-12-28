import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
// @ts-expect-error a plain script
import { check } from "../extras/funds-notice.mjs";

const DAY = 86_400_000, T = Date.UTC(2027, 0, 1, 12), RULE = /^eyes-\d{8}-\d{4}$/;

test("low once, the same notice until a top-up, then out, then a new one", () => {
  let s: unknown, list: { notices: { id: string; state: string; days: number; at: string }[] };
  const at = (day: number, credits: number, usage: number) => { ({ state: s, list } = check(s, { credits, usage }, T + day * DAY)); return list.notices[0]; };
  expect(at(0, 30, 0)).toBeUndefined();
  expect(at(5, 30, 10)).toBeUndefined(); // 20 left at 2 a day
  const low = at(9, 30, 18)!; // 12 left: 6 days
  expect(low).toMatchObject({ state: "low", days: 6, at: new Date(T + 9 * DAY).toISOString() });
  expect(low.id).toMatch(RULE);
  expect(at(10, 30, 18)).toMatchObject({ id: low.id, state: "low" }); // a quiet day is no top-up
  expect(at(16, 30, 30.01)).toMatchObject({ id: low.id, state: "out", days: 0 });
  expect(at(17, 80, 31)).toBeUndefined();
  const again = at(40, 80, 77)!;
  expect(again.state).toBe("low");
  expect(again.id).not.toBe(low.id);
});

test("no history yet: the assumed pace; nothing used: capped at 60 days", () => {
  expect(check(undefined, { credits: 6, usage: 0 }, T).list.notices).toEqual([]);
  expect(check(undefined, { credits: 4, usage: 0 }, T).list.notices[0]).toMatchObject({ state: "low", days: 10 });
  expect(check({ credits: 4, seen: [{ at: T - 2 * DAY, usage: 0 }] }, { credits: 4, usage: 0 }, T).list.notices[0]).toMatchObject({ days: 60 });
});

test("as a program: writes the list, no amount and no key in it, and leaves it alone when the balance can't be read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "funds-")), out = join(dir, "notices", "notices.json"), state = join(dir, "own.json");
  let answer: [number, string] = [200, JSON.stringify({ data: { total_credits: 10, total_usage: 7.77 } })], auth = "";
  const server = createServer((q, r) => { auth = String(q.headers.authorization); r.statusCode = answer[0]; r.end(answer[1]); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const go = (env = "K") => new Promise<{ code: number; text: string }>((done) => execFile(process.execPath, [fileURLToPath(new URL("../extras/funds-notice.mjs", import.meta.url)), "--out", out, "--state", state, "--key-env", env, "--url", url], { env: { ...process.env, K: "secret-key" } }, (e, a, b) => done({ code: e ? 1 : 0, text: a + b })));
  try {
    expect(await go()).toEqual({ code: 0, text: "low, about 5 days\n" });
    expect(auth).toBe("Bearer secret-key");
    const first = readFileSync(out, "utf8");
    expect(Object.keys(JSON.parse(first).notices[0]).sort()).toEqual(["about", "at", "days", "id", "state"]);
    expect(first + readFileSync(state, "utf8")).not.toContain("secret");
    expect(first).not.toContain("2.23");
    expect(readdirSync(join(dir, "notices"))).toEqual(["notices.json"]);
    for (const bad of [[401, "{}"], [200, "{}"], [200, "no"]] as [number, string][]) { answer = bad; const r = await go(); expect(r.code).toBe(1); expect(r.text).not.toContain("secret"); }
    expect((await go("MISSING")).code).toBe(1);
    expect(readFileSync(out, "utf8")).toBe(first);
    writeFileSync(state, "{"); answer = [200, JSON.stringify({ data: { total_credits: 10, total_usage: 8 } })];
    expect((await go()).code).toBe(1); // rather silent than a second notice
    expect(existsSync(out)).toBe(true);
  } finally { server.close(); }
});
