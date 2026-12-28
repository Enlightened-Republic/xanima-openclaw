// Takes something that never happened out of a resident's memory, such as what was said in a test. Lies beside residents.js in `app`.
// node memory.mjs look <id> <from> <to>         Copies the brain first, then lists what was kept between two times. Changes nothing.
// node memory.mjs out <id> <copy> <table:row> …  Takes out these rows and nothing else. Only while `xanima-residents` is stopped.
// A time is like 2026-12-28T18:12:00Z. The way back is the copy: stop, put it in the place of brain.db, delete brain.db-wal and brain.db-shm, start.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import Database from "better-sqlite3";

const home = join(dirname(fileURLToPath(import.meta.url)), ".."), [what, id, ...rest] = process.argv.slice(2);
const fail = (m) => { console.error(m); process.exit(1); };
if (!["look", "out"].includes(what) || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id ?? "")) fail("node memory.mjs look <id> <from> <to>   or   node memory.mjs out <id> <copy> <table:row> ...");
const data = JSON.parse(gunzipSync(readFileSync(join(home, "settings.json.gz"))).toString("utf8")).dataDir, file = join(home, data, id, "brain.db");
if (!existsSync(file)) fail("There is no such brain.");
/** Where words are kept. Not the counters and what is made from the rest: those follow, or fade by themselves.
    Nor who they know: a lot hangs on that. */
const LEFT_OUT = /^(?:sqlite_|schema_version$|meta_kv$|self_model$|inner_state$|inner_needs$|inner_wakes$|inner_wake_state$|inner_bonds$)|_fts|nodes_vec/;
const tables = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name).filter((t) => !LEFT_OUT.test(t));
const running = () => { try { process.kill(Number(readFileSync(join(home, "run.pid"), "utf8")), 0); return true; } catch { return false; } };
const check = (db) => { const r = db.pragma("integrity_check", { simple: true }); if (r !== "ok") fail(`The brain isn't whole: ${r}`); };

if (what === "look") {
  const [from, to] = rest.map((t) => Date.parse(t));
  if (!(from < to)) fail("Two times are needed, the earlier one first.");
  const dir = join(home, "copies"), copy = join(dir, `${id}-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
  mkdirSync(dir, { recursive: true });
  const live = new Database(file, { readonly: true });
  await live.backup(copy);
  live.close();
  const db = new Database(copy);
  check(db);
  console.log(`COPY ${copy}`);
  const inside = (v) => { const t = typeof v === "number" ? (v < 1e11 ? v * 1000 : v) : typeof v === "string" && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v) ? Date.parse(/Z|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(" ", "T")}Z`) : NaN; return t >= from && t <= to; };
  for (const t of tables(db)) {
    let rows;
    try { rows = db.prepare(`SELECT rowid AS _row, * FROM "${t}"`).all(); } catch { continue; } // a table without row numbers holds no words here
    for (const { _row, ...r } of rows) if (Object.values(r).some(inside)) console.log(`${t}:${_row} ${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null && !Buffer.isBuffer(v)))).slice(0, 700)}`);
  }
  db.close();
} else {
  const [copy, ...rows] = rest;
  if (running()) fail("Stop xanima-residents first: node manage.mjs stop");
  if (!copy || !existsSync(copy)) fail("Name the copy that `look` made. Without a way back nothing is taken out.");
  const db = new Database(file), known = new Set(tables(db)), list = rows.map((r) => { const m = /^([a-z_]+):(\d+)$/.exec(r); if (!m || !known.has(m[1])) fail(`"${r}" isn't a row that can be taken out.`); return [m[1], Number(m[2])]; });
  if (!list.length) fail("Name the rows.");
  check(db);
  const was = new Database(copy, { readonly: true });
  db.transaction(() => {
    for (const [t, n] of list) {
      const q = `SELECT * FROM "${t}" WHERE rowid = ?`, now = db.prepare(q).get(n), then = was.prepare(q).get(n), key = (r) => JSON.stringify([r?.id, r?.created_at, r?.at]);
      if (!now || !then || key(now) !== key(then)) throw new Error(`${t}:${n} isn't the row that was looked at. Nothing was taken out.`);
      db.prepare(`DELETE FROM "${t}" WHERE rowid = ?`).run(n);
    }
    const broken = db.pragma("foreign_key_check");
    if (broken.length) throw new Error(`Something else still needs one of these rows (${broken[0].table}). Nothing was taken out.`);
  })();
  was.close();
  check(db);
  db.pragma("wal_checkpoint(TRUNCATE)");
  db.close();
  console.log(`Taken out: ${list.length} rows. The way back is ${copy}`);
}
