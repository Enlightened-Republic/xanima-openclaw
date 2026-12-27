// A copy of a file before an agent writes over it.
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import * as core from "xanima-core";
import plugin from "../src/index.js";
import { KEEP_FILE, KEEP_TOTAL, KeptFiles, changes } from "../src/kept.js";
import { makeMockApi } from "./mock-api.js";

let dir = "", stops: Array<() => Promise<unknown>> = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "kept-")); });
afterEach(async () => { for (const s of stops) await s(); stops = []; rmSync(dir, { recursive: true, force: true }); });
const id = () => `labmoss-${randomUUID().slice(0, 6)}`, put = (n: string, t: string | Buffer) => { const f = join(dir, n); writeFileSync(f, t); return f; };
const folder = (a: string) => join(core.resolveDataDir(), "kept", a), list = (a: string) => (existsSync(folder(a)) ? readdirSync(folder(a)) : []);

test("which calls change a file", () => {
  expect(changes("write", { path: "a.md", content: "" })).toEqual({ paths: ["a.md"], whole: true });
  expect(changes("edit", { file_path: "a.md" })).toEqual({ paths: ["a.md"], whole: false });
  expect(changes("apply_patch", { input: "…" }, ["a", "b"])).toEqual({ paths: ["a", "b"], whole: false });
  for (const t of ["read", "exec", "brain_do"]) expect(changes(t, { path: "a.md" })).toBeNull();
  expect(changes("write", undefined)).toBeNull();
});

test("the old content is kept once, for this user only, and they are told once", async () => {
  const k = new KeptFiles(), a = id(), f = put("LOG.md", "Monday: planted beans.");
  const to = (await k.keep(a, "LOG.md", true, dir, "gone"))!;
  expect(readFileSync(to, "utf8")).toBe("Monday: planted beans."); if (process.platform !== "win32") expect(statSync(to).mode & 0o777).toBe(0o600);
  await k.keep(a, f, true, undefined, "gone again"); expect(list(a)).toHaveLength(1);
  expect(k.tell(a)).toBe(`[Kept for you] You wrote over a file. What was in it before is here:\n${f} -> ${to}`); expect(k.tell(a)).toBe("");
  await k.keep(a, f, false, undefined); expect(k.tell(a)).toBe(""); // an edit keeps a copy and says nothing
});

test("nothing for a new file, the same content, an empty one, a big one, a folder, or a relative path from nowhere", async () => {
  const k = new KeptFiles(), a = id(), f = put("a.md", "same"), big = put("big.bin", Buffer.alloc(KEEP_FILE + 1));
  for (const [p, next] of [[join(dir, "new.md")], [f, "same"], [put("empty.md", "")], [big], [dir]] as Array<[string, string?]>) expect(await k.keep(a, p, true, dir, next)).toBeNull();
  expect(await k.keep(a, "a.md", true, undefined)).toBeNull(); expect(list(a)).toEqual([]); expect(k.tell(a)).toBe("");
});

test.each([".env", ".env.local", "server.key", "labmoss.token", "credentials.json", "my-passwords.txt", "PHONE.md", "openclaw.json", "id_ed25519", "auth-profiles.json"])("never a copy of %s", async (n) => {
  const a = id(); expect(await new KeptFiles().keep(a, put(n, "hush"), true, undefined)).toBeNull(); expect(list(a)).toEqual([]);
});

test("the oldest copies make room, and an odd agent id stays inside the folder", async () => {
  const k = new KeptFiles(), a = id(), n = Math.floor(KEEP_TOTAL / KEEP_FILE), files: string[] = [];
  for (let i = 0; i <= n; i++) { const c = (await k.keep(a, put(`f${i}.bin`, Buffer.alloc(KEEP_FILE, i + 1)), false, undefined))!; utimesSync(c, i + 1, i + 1); files.push(c); }
  expect(list(a)).toHaveLength(n); expect(existsSync(files[0]!)).toBe(false); expect(existsSync(files[n]!)).toBe(true);
  const c = (await k.keep("../../evil", put("x.md", "x"), false, undefined))!; expect(c.startsWith(join(core.resolveDataDir(), "kept"))).toBe(true); expect(c).not.toContain("..");
});

test("through the plugin: the write tool, then the next turn of their own says where it is; a group chat doesn't", async () => {
  const a = id(), pc = { agents: [a], consolidationCronEnabled: false, innerLife: { selfWake: true } };
  const m = makeMockApi(pc, { workspaceDir: dir, configFile: { plugins: { entries: { xanima: { enabled: true, config: pc } } } } } as never);
  (m.api.runtime as Record<string, unknown>)["subagent"] = { async run() { return { runId: "r" }; }, async waitForRun() { return { status: "ok" }; } };
  plugin.register(m.api as never); await m.fire("gateway_start", {}, {}); stops.push(() => m.fire("gateway_stop", {}, {}));
  const ctx = (s: string) => ({ agentId: a, sessionKey: `agent:${a}:${s}` }), begin = async (s: string) => JSON.stringify(await m.fire("before_prompt_build", { prompt: "Hello?", messages: [] }, ctx(s)));
  put("LOG.md", "Monday: planted beans.");
  const r = await m.fire("before_tool_call", { toolName: "write", params: { path: "LOG.md", content: "Tuesday." } }, ctx("main"));
  expect(r.every((x) => x === undefined)).toBe(true); // it never blocks or changes the call
  expect(list(a)).toHaveLength(1);
  expect(await begin("discord:channel:12")).not.toContain("Kept for you");
  expect(await begin("main")).toContain("Kept for you"); expect(await begin("main")).not.toContain("Kept for you");
});
