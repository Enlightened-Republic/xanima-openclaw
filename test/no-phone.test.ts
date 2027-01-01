/** An agent whose name is on no phone would never be woken by a text, and nobody would know why. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { ContactWatch } from "../src/contact.js";
import { listConfiguredAgents } from "../src/remote/agents.js";

it("is said once, and another name of theirs is enough", async () => {
  const dir = mkdtempSync(join(tmpdir(), "phones-")), file = join(dir, "p.json"), warn = vi.fn(), record = vi.fn(async () => true);
  writeFileSync(file, JSON.stringify({ phones: [{ who: "Captain Moss", chats: [{ chat: "c1", from: "citizen", unread: 1, n: 5 }] }, { who: "Wren", chats: [] }] }));
  const watch = (also?: string) => new ContactWatch({ live: () => ({ alerts: [{ file }] }), agents: () => ["main", "wren"], isOn: () => true, nameOf: () => undefined, alsoNamed: (a) => (a === "main" ? also : undefined), record, signal: () => 0, log: { warn } });
  try {
    const w = watch(); await w.check(); await w.check();
    expect(record).not.toHaveBeenCalled(); expect(warn).toHaveBeenCalledTimes(1); expect(warn.mock.calls[0]![0]).toMatch(/"agentId":"main".*a name no agent here goes by/);
    expect(await watch("Moss").check()).toEqual(["main"]); expect(warn).toHaveBeenCalledTimes(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  expect(listConfiguredAgents({ agents: { entries: { main: { name: "Main", identity: { name: "Moss" } }, wren: { identity: { name: "Wren" } } } } })).toEqual([{ id: "main", name: "Main", called: "Moss" }, { id: "wren", name: "Wren" }]);
});
