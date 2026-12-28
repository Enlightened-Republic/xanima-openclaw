// node windows/assemble.mjs <new folder>     after `npm ci` and `npm run build`
//
// Puts together what a Windows PC (x64, Node 24) needs to run `xanima-residents`, and checks the native parts first.
// It compiles nothing: those parts are the ones their makers publish. It deletes nothing either: what npm fetched
// stays in a folder of the system's temporary files. Works on any system.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const NODE = "24.22.2", PARTS = { "better-sqlite3": "12.11.1", "sqlite-vec": "0.1.9", "sqlite-vec-windows-x64": "0.1.9" };
const SUMS = {
  "better-sqlite3/build/Release/better_sqlite3.node": "e75b8c024a85179d8e0e51203a8b8867916e9a51327ce3953db5f8483cc9a91e",
  "sqlite-vec-windows-x64/vec0.dll": "fcf98662a7ad9dce394b96a88f91032047823831b951c76636787c312a6476e6",
};
const here = dirname(fileURLToPath(import.meta.url)), out = process.argv[2] && resolve(process.argv[2]);
const stop = (m, code = 1) => { console.error(m); process.exit(code); };
if (!out || existsSync(join(out, "app"))) stop("Use: node windows/assemble.mjs <new folder>", 2);
const sum = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

const tmp = mkdtempSync(join(tmpdir(), "residents-")), got = join(tmp, "node_modules"), sqlite = join(got, "better-sqlite3");
writeFileSync(join(tmp, "package.json"), JSON.stringify({ private: true, dependencies: PARTS }));
execFileSync("npm", ["install", "--ignore-scripts", "--force", "--os=win32", "--cpu=x64", "--no-audit", "--no-fund"], { cwd: tmp, stdio: "inherit", shell: process.platform === "win32" });
execFileSync(process.execPath, [join(got, "prebuild-install", "bin.js"), "--platform", "win32", "--arch", "x64", "--runtime", "node", "--target", NODE], { cwd: sqlite, stdio: "inherit" });
for (const [f, want] of Object.entries(SUMS)) if (sum(join(got, f)) !== want) stop(`${f} isn't the file this was tested with. Nothing was put together.`);

const app = join(out, "app"), into = join(app, "node_modules");
mkdirSync(into, { recursive: true });
for (const m of ["bindings", "file-uri-to-path", "sqlite-vec", "sqlite-vec-windows-x64"]) cpSync(join(got, m), join(into, m), { recursive: true });
for (const f of ["package.json", "LICENSE", "lib", "build/Release/better_sqlite3.node"]) cpSync(join(sqlite, f), join(into, "better-sqlite3", f), { recursive: true });
writeFileSync(join(app, "package.json"), '{"private":true,"type":"module"}\n');
cpSync(join(here, "..", "dist", "residents.js"), join(app, "residents.js"));
cpSync(join(here, "run.mjs"), join(app, "run.mjs"));
cpSync(join(here, "memory.mjs"), join(app, "memory.mjs"));
for (const f of ["manage.mjs", "README.md"]) cpSync(join(here, f), join(out, f));

for (const f of [...Object.keys(SUMS).map((f) => `app/node_modules/${f}`), "app/residents.js", "app/run.mjs", "app/memory.mjs", "manage.mjs"]) console.log(`${sum(join(out, f))}  ${f}`);
console.log(`It still needs settings.json.gz, beside manage.mjs. What npm fetched is in ${tmp}.`);
