/** Pictures go through pngjs and jpeg-js, which the built plugin takes from dist/shared.cjs. Here the real eyes.ts is built that way and opens real pictures, in two copies of the plugin. */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { afterAll, beforeAll, expect, it } from "vitest";
// @ts-expect-error plain build script, no types
import { shareOnce } from "../share-once.mjs";

type Built = Pick<typeof import("../src/eyes.js"), "enlarge" | "greyOf" | "pictureType"> & { PNG: unknown };
const root = resolve(__dirname, ".."), require = createRequire(import.meta.url);
let dir = "", copies: Built[] = [], key = "";

beforeAll(async () => {
  dir = mkdtempSync(join(root, "node_modules", ".share-once-pictures-")); // in here, so the native modules are found
  const out = join(dir, "dist"); mkdirSync(out); writeFileSync(join(dir, "package.json"), '{"type":"module"}');
  const shared = await shareOnce({ packages: { "jpeg-js": "default", pngjs: ["PNG"] }, outfile: join(out, "shared.cjs"), requirePath: "./shared.cjs", target: "node22", resolveDir: root });
  key = shared.key;
  await build({
    bundle: true, platform: "node", target: "node22", format: "esm", outfile: join(out, "index.js"), logLevel: "silent",
    stdin: { contents: 'export { enlarge, greyOf, pictureType } from "./src/eyes.ts";\nexport { PNG } from "pngjs";', resolveDir: root, loader: "ts" },
    external: ["better-sqlite3", "sqlite-vec", "node:*"],
    banner: { js: `import { createRequire as __createRequire } from "node:module";\nconst require = __createRequire(import.meta.url);\n${shared.banner}` },
    plugins: [shared.plugin],
  });
  copies = [1, 2].map((n) => {
    const at = join(dir, `copy-${n}`); mkdirSync(at);
    for (const f of ["index.js", "shared.cjs"]) copyFileSync(join(out, f), join(at, f));
    return require(join(at, "index.js")) as Built;
  });
}, 60_000);
afterAll(() => { delete (globalThis as unknown as Record<symbol, unknown>)[Symbol.for(key)]; rmSync(dir, { recursive: true, force: true }); });

it("both copies use one set of picture libraries, and index.js has none of its own", () => {
  expect(copies[0]!.enlarge).not.toBe(copies[1]!.enlarge); expect(copies[0]!.PNG).toBe(copies[1]!.PNG);
  expect(readFileSync(join(dir, "dist", "index.js"), "utf8")).not.toMatch(/maxMemoryUsageInMB limit exceeded|unrecognised content at end of stream/);
});
it("a jpeg becomes 32 x 24 in grey", () => {
  const data = Buffer.alloc(64 * 48 * 4, 255); for (let i = 0; i < 64 * 24 * 4; i++) data[i] = 0;
  const jpg = jpeg.encode({ data, width: 64, height: 48 }, 95).data;
  for (const c of copies) { const g = c.greyOf(jpg); expect(g).toHaveLength(768); expect(g[0]).toBeLessThan(20); expect(g[767]).toBeGreaterThan(235); expect(c.pictureType(jpg)).toBe("image/jpeg"); }
});
it("small art in png is enlarged, and a broken one is refused", () => {
  const p = new PNG({ width: 2, height: 1 }); p.data = Buffer.from([255, 0, 0, 255, 0, 0, 0, 0]); const png = PNG.sync.write(p);
  for (const c of copies) {
    const e = c.enlarge(png), b = PNG.sync.read(e.data);
    expect(e).toMatchObject({ w: 2, h: 1, times: 384 }); expect([...b.data.subarray(383 * 4, 385 * 4)]).toEqual([255, 0, 0, 255, 205, 205, 205, 255]);
    expect(() => c.enlarge(png.subarray(0, png.length - 20))).toThrow();
  }
});
