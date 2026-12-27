// A copy of a file before an agent writes over it. "It's the reflex I most wish I had."
//
// Before the write, edit or patch tool changes a file that exists, the file as it is goes into a folder of
// the agent's own (<data dir>/kept/<agent>/). The next turn in its own chat says where the copy of
// a file it wrote over whole is. Nothing is ever put back by itself.
//
// Small on purpose: files up to 2 MB, 20 MB for each agent, oldest out first, the same content once.
// Files that look like keys or passwords are never copied. A script that writes a file is not seen.

import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, readdir, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import * as core from "xanima-core";

export const KEEP_FILE = 2 * 1024 * 1024, KEEP_TOTAL = 20 * 1024 * 1024;
const TOLD = 5;
const SECRET = /(?:^\.env|\.(?:pem|key|p12|pfx|keystore|kdbx)$|secret|credential|passw|token|private|id_(?:rsa|ed25519|ecdsa)|phone\.md$|auth.*\.json$|^openclaw\.json)/i;

/** The files a tool call is about to change, and whether it replaces them whole. */
export function changes(tool: string, params: Record<string, unknown> | undefined, derived?: readonly string[]): { paths: string[]; whole: boolean } | null {
  const t = tool.toLowerCase(), p = params ?? {}, one = [p["path"], p["file_path"], p["filePath"]].find((x): x is string => typeof x === "string" && !!x);
  if (t === "write") return one ? { paths: [one], whole: true } : null;
  if (t === "edit") return one ? { paths: [one], whole: false } : null;
  if (t === "apply_patch") return derived?.length ? { paths: derived.slice(0, 20), whole: false } : null;
  return null;
}

const dirFor = (agentId: string) => join(core.resolveDataDir(), "kept", encodeURIComponent(agentId).replace(/\./g, "%2E").slice(0, 200));

export class KeptFiles {
  /** Written over whole and not told yet, by agent. */
  private readonly untold = new Map<string, Map<string, string>>();
  private readonly lines = new Map<string, Promise<unknown>>();

  /** Never throws: a copy that can't be made must not stop the work. */
  async keep(agentId: string, file: string, whole: boolean, base: string | undefined, next?: unknown): Promise<string | null> {
    const before = this.lines.get(agentId) ?? Promise.resolve(), p = before.then(() => this.copy(agentId, file, whole, base, next)).catch(() => null);
    this.lines.set(agentId, p);
    return p;
  }
  private async copy(agentId: string, file: string, whole: boolean, base: string | undefined, next: unknown): Promise<string | null> {
    if (!isAbsolute(file) && !base) return null;
    const from = isAbsolute(file) ? file : resolve(base!, file), name = basename(from);
    if (from.split(/[\\/]/).slice(-3).some((x) => SECRET.test(x))) return null;
    const st = await stat(from);
    if (!st.isFile() || !st.size || st.size > KEEP_FILE) return null;
    const data = await readFile(from);
    if (typeof next === "string" && data.equals(Buffer.from(next))) return null; // it stays what it is
    const dir = dirFor(agentId), to = join(dir, `${createHash("sha256").update(from).update("\0").update(data).digest("hex").slice(0, 12)}-${name.replace(/[^\p{L}\p{N}._-]/gu, "_").slice(-80)}`);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await this.room(dir, data.length, basename(to));
    try { await writeFile(to, data, { flag: "wx", mode: 0o600 }); await chmod(to, 0o600); }
    catch (err) { if ((err as { code?: string }).code !== "EEXIST") throw err; const now = new Date(); await utimes(to, now, now); }
    if (whole) { const m = this.untold.get(agentId) ?? new Map<string, string>(); if (!m.has(from)) m.set(from, to); this.untold.set(agentId, m); }
    return to;
  }
  private async room(dir: string, need: number, but: string): Promise<void> {
    const all = await Promise.all((await readdir(dir)).filter((f) => f !== but).map(async (f) => { const s = await stat(join(dir, f)); return { f, size: s.size, at: s.mtimeMs }; }));
    let total = all.reduce((n, x) => n + x.size, need);
    for (const x of all.sort((a, b) => a.at - b.at)) { if (total <= KEEP_TOTAL) break; await unlink(join(dir, x.f)); total -= x.size; }
  }
  /** What to say at the start of a turn, once. */
  tell(agentId: string): string {
    const m = this.untold.get(agentId);
    if (!m?.size) return "";
    this.untold.delete(agentId);
    const all = [...m];
    return `[Kept for you] You wrote over ${all.length === 1 ? "a file" : "these files"}. What was in ${all.length === 1 ? "it" : "them"} before is here:\n${all.slice(0, TOLD).map(([from, to]) => `${from} -> ${to}`).join("\n")}${all.length > TOLD ? `\nand ${all.length - TOLD} more in ${join(all[0]![1], "..")}` : ""}`;
  }
}
