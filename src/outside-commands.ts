// Commands that fetch other people's words without a web address in them (`outsideCommands`).
//
// `acme get inbox` and `node check-mail.mjs` can both bring in what strangers wrote, and nothing in
// the command says so. The owner names what to look for ("acme", "api.acme.example"), and it counts
// when it is in the command, or in a script the command runs, or in a file of theirs which that
// script uses. Only what is named counts: a script with some web address in it doesn't, or nearly
// everything an agent runs would.
//
// It reads files as they are after the command ran. It can't see: a program that isn't text, a
// package's own code, a script whose path is put together while running, one that is gone or changed
// by then, and one that runs on another machine or in a sandbox with paths of its own. And when a
// script saves what it fetched, reading that file later on is reading a file.

import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";

const MAX_FILES = 30, MAX_BYTES = 256 * 1024;
const EXT = "(?:[cm]?[jt]s|py|ps1|psm1|sh|bash|zsh|bat|cmd|rb|php|pl)";
const SCRIPT = new RegExp(`\\.${EXT}$`, "i");
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** Whole words: "acme" is in `acme get`, "api.acme.example" and "ACME_KEY", not in "pacmera". */
const names = (text: string, words: readonly string[]) => words.some((w) => w.trim() !== "" && new RegExp(`(?<![a-z0-9])${w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i").test(text));

/** The text that a shell tool was given. */
export function commandOf(params: Record<string, unknown> | undefined): string {
  const p = obj(params?.["args"]) ?? params;
  const c = p?.["command"] ?? p?.["cmd"];
  return typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => typeof x === "string").join(" ") : "";
}
/** Where it ran, the surest first: what the tool said, what it was told, the agent's own folder. */
function foldersOf(params: Record<string, unknown> | undefined, result: unknown, workspace: string | undefined): string[] {
  const p = obj(params?.["args"]) ?? params, d = obj(obj(result)?.["details"]);
  const base = [d?.["cwd"], workspace].find((x): x is string => typeof x === "string" && isAbsolute(x));
  const told = p?.["workdir"] ?? p?.["cwd"];
  const at = typeof told === "string" && told ? (isAbsolute(told) ? told : base ? resolve(base, told) : undefined) : undefined;
  return [...new Set([d?.["cwd"], at, workspace].filter((x): x is string => typeof x === "string" && isAbsolute(x)))];
}

const read = (f: string): string | null => { try { const s = statSync(f); return s.isFile() && s.size <= MAX_BYTES ? readFileSync(f, "utf8") : null; } catch { return null; } };
/** A path as it was written in a command, on this computer. "" when it isn't one to look at. */
function path(raw: string): string {
  if (raw.includes("://") || /^(?:\\\\|\/\/)/.test(raw)) return ""; // an address, or another machine
  const p = raw.replace(/^~(?=[/\\]|$)/, homedir()).replace(/%(\w+)%|\$env:(\w+)|\$\{(\w+)\}|\$(\w+)/gi, (m, a, b, c, d) => (/^home$/i.test(a ?? b ?? c ?? d) ? homedir() : process.env[a ?? b ?? c ?? d] ?? m));
  return process.platform === "win32" ? p.replace(/^\/([a-z])\//i, "$1:/") : p; // Git Bash
}
const pieces = (text: string) => [...text.matchAll(/"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`|([^\s"'`;,()|&<>=]+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? "");

/** The files on this computer that a command or a script names, or a script uses. */
function filesIn(text: string, folders: readonly string[], isCommand: boolean): string[] {
  const all = pieces(text), found: string[] = [];
  const at = (p: string) => (isAbsolute(p) ? [p] : folders.map((d) => resolve(d, p)));
  for (const raw of all) {
    const p = path(raw), short = isCommand && /[/\\]/.test(p) && !/\.\w+$/.test(p); // ./check-mail
    if (p && (SCRIPT.test(p) || short)) found.push(...at(p).filter((f) => !short || read(f)?.startsWith("#!")));
    // A quoted command inside a script or another command: bash -c "node check-mail.mjs"
    if (/\s/.test(raw)) for (const q of raw.split(/[\s"'`;,()|&<>=]+/)) { const r = path(q); if (r && SCRIPT.test(r)) found.push(...at(r)); }
  }
  if (!isCommand) {
    for (const m of text.matchAll(/\b(?:from|import|require)\b\s*\(?\s*["'](\.{1,2}\/[^"'\n]+)["']/g)) for (const e of ["", ".js", ".mjs", ".cjs", ".ts", "/index.js", "/index.ts"]) found.push(...at(m[1]! + e));
    for (const m of text.matchAll(/^[ \t]*(?:from|import)[ \t]+\.?(\w+(?:\.\w+)*)/gm)) found.push(...at(`${m[1]!.replace(/\./g, "/")}.py`));
  }
  return found;
}
/** `npm run mail` is what package.json says it is. */
function packageScripts(command: string, folders: readonly string[]): string[] {
  const run = [...command.matchAll(/\b(?:npm|pnpm|yarn|bun)(?:\.cmd)?\s+(?:run(?:-script)?\s+)?([\w:.-]+)|\bnode\s+--run\s+([\w:.-]+)/g)].map((m) => m[1] ?? m[2] ?? "");
  if (!run.length) return [];
  return folders.flatMap((d) => { try { const s = obj(obj(JSON.parse(read(resolve(d, "package.json")) ?? "null"))?.["scripts"]); return run.flatMap((n) => (s && Object.hasOwn(s, n) && typeof s[n] === "string" ? [s[n] as string] : [])); } catch { return []; } });
}

/** Whether this command, or a script it runs, has one of the owner's words in it. */
export function runsOutside(words: readonly string[], params: Record<string, unknown> | undefined, result?: unknown, workspace?: string): boolean {
  const command = commandOf(params);
  if (!words.length || !command) return false;
  const folders = foldersOf(params, result, workspace);
  for (const m of command.matchAll(/(?:^|[\s;&|(])(?:cd|pushd|Set-Location)\s+(?:\/d\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/gi)) {
    const to = path(m[1] ?? m[2] ?? m[3]!);
    if (to) folders.push(...(isAbsolute(to) ? [to] : folders.map((d) => resolve(d, to))));
  }
  const commands = [command, ...packageScripts(command, folders)];
  if (commands.some((c) => names(c, words))) return true;
  const queue = commands.flatMap((c) => filesIn(c, folders, true)), seen = new Set<string>();
  for (let n = 0; queue.length && n < MAX_FILES;) {
    const f = queue.shift()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const text = read(f);
    if (text === null) continue;
    n++;
    if (names(text, words)) return true;
    queue.push(...filesIn(text, [dirname(f), ...folders], false));
  }
  return false;
}
