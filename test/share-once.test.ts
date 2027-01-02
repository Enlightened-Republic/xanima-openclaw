import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error plain build script, no types
import { shareOnce } from "../share-once.mjs";

// OpenClaw evaluates a new copy of the plugin every time it reloads it, and Node
// keeps every copy. The libraries must be evaluated once however often that is.
describe("share-once: libraries load once per process", () => {
  let dir: string;
  const counts = globalThis as unknown as Record<string, number | undefined>;
  const require = createRequire(import.meta.url);

  const plugin = async (marker: string): Promise<string> => {
    const lib = join(dir, `lib-${marker}.js`), entry = join(dir, `entry-${marker}.js`), out = join(dir, `dist-${marker}`);
    writeFileSync(lib, `globalThis.__libLoads = (globalThis.__libLoads ?? 0) + 1;\nexport class Thing { mark() { return ${JSON.stringify(marker)}; } }\nexport const unused = "never-shipped";\n`);
    mkdirSync(out);
    writeFileSync(join(out, "package.json"), '{"type":"module"}');
    writeFileSync(entry, `import { Thing } from ${JSON.stringify("the-lib")};\nglobalThis.__entryLoads = (globalThis.__entryLoads ?? 0) + 1;\nexport { Thing };\nexport const mark = new Thing().mark();\n`);
    mkdirSync(join(dir, "node_modules", "the-lib"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "the-lib", "package.json"), '{"name":"the-lib","type":"module","main":"index.js"}');
    writeFileSync(join(dir, "node_modules", "the-lib", "index.js"), readFileSync(lib));
    const shared = await shareOnce({ packages: { "the-lib": ["Thing"] }, outfile: join(out, "shared.cjs"), requirePath: "./shared.cjs", target: "node22", resolveDir: dir });
    await build({
      bundle: true, platform: "node", target: "node22", format: "esm", entryPoints: [entry], outfile: join(out, "index.js"), external: ["node:*"], logLevel: "silent",
      banner: { js: `import { createRequire as __createRequire } from "node:module";\nconst require = __createRequire(import.meta.url);\n${shared.banner}` },
      plugins: [shared.plugin],
    });
    return out;
  };
  /** What OpenClaw does on a reload: the same files at a new path. */
  const load = (from: string, n: number): { Thing: unknown; mark: string } => {
    const at = join(dir, `copy-${n}-${Math.random().toString(36).slice(2)}`);
    mkdirSync(at);
    for (const f of ["package.json", "index.js", "shared.cjs"]) writeFileSync(join(at, f), readFileSync(join(from, f)));
    return require(join(at, "index.js")) as { Thing: unknown; mark: string };
  };

  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "share-once-")); counts.__libLoads = counts.__entryLoads = undefined; });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("evaluates the libraries once for many copies of the plugin", async () => {
    const out = await plugin("one");
    const copies = Array.from({ length: 5 }, (_, n) => load(out, n));
    expect(counts.__entryLoads).toBe(5);
    expect(counts.__libLoads).toBe(1);
    expect(new Set(copies.map((c) => c.Thing)).size).toBe(1);
  });

  it("gives a build with another library version its own copy", async () => {
    expect(load(await plugin("old"), 1).mark).toBe("old");
    expect(load(await plugin("new"), 2).mark).toBe("new");
    expect(counts.__libLoads).toBe(2);
  });

  it("keeps library code out of index.js and unused code out of shared.cjs", async () => {
    const out = await plugin("small");
    expect(readFileSync(join(out, "index.js"), "utf8").includes("__libLoads")).toBe(false);
    expect(readFileSync(join(out, "shared.cjs"), "utf8").includes("never-shipped")).toBe(false);
  });
});
