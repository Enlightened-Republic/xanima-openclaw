// lab/try-world.mjs: what it finds right and wrong in a world, asked as one made-up agent.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { tryWorld } from "../lab/try-world.mjs";

let server: Server | undefined;
afterEach(() => new Promise<void>((ok) => (server ? server.close(() => ok()) : ok())));

type Asked = { op: string; agent: string; id?: string; mark?: boolean };
type Answer = Record<string, unknown>;
const NOTE = "meet me by the old gate";
const good: Record<string, (b: Asked) => Answer> = {
  where: () => ({ place: "a secret garden", senses: { weather: "rain" } }),
  look: () => ({ sees: ["On the wall: [visitor 1]"], can: ["wave"], visitors: [{ n: 1, visitor: true, says: NOTE }] }),
  body: () => ({ body: { arm: { poses: ["up"] } } }),
  do: () => ({ ok: true, did: "You wave." }),
  turn: () => ({}),
};
const world = async (over: Partial<typeof good> = {}, keys: Record<string, string> = { trial: "k1" }) => {
  const asked: Asked[] = [], all = { ...good, ...over };
  server = createServer((q, r) => {
    let s = "";
    q.on("data", (d) => (s += d)).on("end", () => {
      const b = JSON.parse(s) as Asked, key = q.headers.authorization;
      const status = !Object.values(keys).some((k) => key === `Bearer ${k}`) ? 401 : key !== `Bearer ${keys[b.agent]}` ? 403 : 200;
      if (status === 200) asked.push(b);
      r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(status === 200 ? (all[b.op]?.(b) ?? {}) : {}));
    });
  });
  await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}`, asked };
};
const wrong = (all: Array<{ name: string; state: string }>) => all.filter((r) => r.state === "wrong").map((r) => r.name);

it("finds nothing wrong in a good world, and doesn't say what is in it", async () => {
  const w = await world(), all = await tryWorld({ url: w.url, agent: "trial", other: "fern", key: "k1", act: "wave" });
  expect(wrong(all)).toEqual([]);
  expect(JSON.stringify(all)).not.toMatch(/garden|wave|gate/);
  expect(w.asked.every((b) => b.mark === true)).toBe(true);
  const ids = w.asked.filter((b) => b.op === "do").map((b) => b.id);
  expect(ids).toHaveLength(2); expect(ids[0]).toBe(ids[1]);
});

it("does nothing in the world unless it is told what", async () => {
  const w = await world();
  await tryWorld({ url: w.url, agent: "trial", key: "k1" });
  expect(w.asked.map((b) => b.op)).not.toContain("do");
});

it("finds a key that opens everybody, words without a mark, and an act that says nothing about what happened", async () => {
  const w = await world({ look: () => ({ sees: [`On the wall: ${NOTE}`], can: [], visitors: [{ n: 1, visitor: true, says: NOTE }] }), do: () => ({ ok: true }) }, { trial: "k1", fern: "k1" });
  expect(wrong(await tryWorld({ url: w.url, agent: "trial", other: "fern", key: "k1", act: "wave" }))).toEqual(["own key only", "strangers' words in look", "what really happened"]);
});

it("says so when nobody answers", async () => {
  const w = await world();
  await new Promise<void>((ok) => server!.close(() => ok())); server = undefined;
  expect(await tryWorld({ url: w.url, agent: "trial", key: "k1" })).toMatchObject([{ name: "where", state: "wrong" }]);
});
