import { build } from "esbuild";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

// OpenClaw evaluates a fresh copy of dist/index.js on many occasions (a plugin
// setting is saved, a sign-in is added, an agent's tool list is opened after a
// change), and Node never unloads an evaluated ES module. Everything bundled in
// index.js therefore stays in the Gateway's heap once per load.
//
// The third-party libraries hold no state of ours, so they go into one
// CommonJS file that the whole process loads once. It is kept on globalThis
// under a key made from its content: a build with other library versions gets
// its own copy and can never be handed an older one.
//
// Do not add xanima-core here: it holds the open databases and the extraction
// queue, and one copy's cleanup would close them for another.
const SYMBOL_PREFIX = "xanima-openclaw/shared@";

/**
 * Bundles `packages` ({ "module": ["name", ...] }, or "default" for a module
 * used through its default export) into `outfile` and returns what index.js
 * needs to use it. Only the listed names are kept, so unused library code is
 * still dropped; importing a name that is not listed fails the build.
 * `requirePath` is how index.js reaches the file (it must stay a literal, so
 * OpenClaw's capture finds it and copies it along).
 */
export async function shareOnce({ packages, outfile, requirePath, target, resolveDir = process.cwd() }) {
  const result = await build({
    bundle: true,
    platform: "node",
    target,
    format: "cjs",
    write: false,
    external: ["node:*"],
    legalComments: "inline",
    stdin: {
      contents: Object.entries(packages).map(([from, names], i) => {
        const listed = names === "default" ? [["default", `d${i}`]] : names.map((n, j) => [n, `n${i}_${j}`]);
        return `import { ${listed.map(([n, as]) => `${n} as ${as}`).join(", ")} } from ${JSON.stringify(from)};\n`
          + `export const m${i} = { ${listed.map(([n, as]) => `${JSON.stringify(n)}: ${as}`).join(", ")} };`;
      }).join("\n"),
      resolveDir,
      loader: "js",
    },
  });
  const code = result.outputFiles[0].contents;
  writeFileSync(outfile, code);
  const key = SYMBOL_PREFIX + createHash("sha256").update(code).digest("hex").slice(0, 16);
  const order = Object.keys(packages);
  return {
    key,
    bytes: code.length,
    /** Goes into index.js's banner, after its `require`. */
    banner: `const __xanimaShared = globalThis[Symbol.for(${JSON.stringify(key)})] ??= require(${JSON.stringify(requirePath)});\n`,
    plugin: {
      name: "share-once",
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => (order.includes(args.path) ? { path: args.path, namespace: "share-once" } : undefined));
        b.onLoad({ filter: /.*/, namespace: "share-once" }, (args) => {
          const names = packages[args.path];
          const from = `__xanimaShared.m${order.indexOf(args.path)}`;
          return {
            contents: (names === "default" ? ["default"] : names)
              .map((n) => (n === "default" ? `export default ${from}.default;` : `export const ${n} = ${from}[${JSON.stringify(n)}];`))
              .join("\n"),
            loader: "js",
          };
        });
      },
    },
  };
}
