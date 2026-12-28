// xanima-residents <settings.json> [--check]     README: "People of a world, without OpenClaw"

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { readConfig } from "./config.js";
import { Residents } from "./residents.js";

const [file, flag] = process.argv.slice(2);
if (!file || (flag && flag !== "--check")) { console.error("Use: xanima-residents <settings.json> [--check]"); process.exit(2); }
try {
  const path = resolve(file), raw = readFileSync(path), text = path.endsWith(".gz") ? gunzipSync(raw) : raw; // packed, so that who they are doesn't turn up in somebody's search
  const r = new Residents(readConfig(JSON.parse(text.toString("utf8")), dirname(path)), { info: (m) => console.log(m), warn: (m) => console.warn(m) });
  if (flag) {
    const all = await r.check();
    for (const x of all) console.log(`${x.id}: ${x.there ? "the world knows them" : "the world doesn't answer for them"}`);
    process.exit(all.every((x) => x.there) ? 0 : 1);
  }
  await r.start();
  let ending = false;
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { if (ending) process.exit(1); ending = true; void r.stop().then(() => process.exit(0)); });
} catch (err) { console.error(err instanceof Error ? err.message : String(err)); process.exit(1); }
