// The settings file of `xanima-residents`: which world, which model, who lives there.

import { isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";

export interface Resident {
  /** The id the world knows them by. Their key file and their brain's folder have this name too. */
  id: string;
  /** What everyone calls them. */
  name: string;
  /** Who they are on the day they are born. Read once: from then on they are who they have become. */
  who: string;
  /** What they can do there, in the world's own words, for what it doesn't list every time: "bake a loaf for <name>". */
  ways?: string[];
  /** What they know by heart, and what would be odd to have to look up: when they open, what their cat is called. Read at every start. */
  knows?: string[];
  /** They have lived here for years, so their first morning with a brain isn't their first day in town. */
  settled?: boolean;
}
export interface ResidentsConfig {
  /** A folder of its own, with one brain for each resident. */
  dataDir: string;
  world: { url: string; tokenFile?: string; tokenEnv?: string };
  model: {
    /** The part before /chat/completions. */
    url: string;
    name: string;
    /** The name of the variable that holds the key, never the key. */
    keyEnv?: string;
    /** Or a file with nothing but the key in it. Read at every question, so a new key needs no restart. */
    keyFile?: string;
    /** For one answer, with what the model thinks before it. Too few, and they stop in the middle of a sentence. */
    maxTokens: number;
    /** The most times a day one resident may ask the model, and all of them together. What is asked while they sleep counts too. */
    perResidentPerDay: number;
    perDay: number;
    /** The most money all of them together may use up in a day, in dollars. For a key that somebody else needs too. */
    usdPerDay?: number;
    /** What a million tokens cost, for a server that doesn't say what an answer cost. */
    usdPerMillion?: { in: number; cached: number; out: number };
    /** How many of `perResidentPerDay` strangers can take up together, so they never use up the day of somebody who lives there.
        After that a visitor's words wake nobody, and the world answers them in its own way. */
    strangersPerDay: number;
    /** And how many the others in this file can take up, when they talk to them. Two who always have an answer would never stop. */
    neighborsPerDay: number;
    /** Goes along with every question, such as `{ "reasoning_effort": "low" }`. */
    extra: Record<string, unknown>;
  };
  residents: Resident[];
  /** The name of the person the world belongs to, for when it says `owner: true`. */
  owner?: string;
  /** How often each of them is asked whether anything is up. That is arithmetic and one question to the world, not to the model. */
  pulseSeconds: number;
  /** On top of `INNER`. See README, "Self-waking". */
  innerLife: Record<string, unknown>;
}

/** People who live somewhere, not agents with a job: they are up more often than an agent's default, and need less quiet first.
    Being spoken to has the model's own limits. A lower one for each hour would let a few busy strangers shut out everybody else. */
const INNER = { enabled: true, selfWake: { enabled: true, dailyMax: 60, restMinutes: 12, quietMinutes: 2, talksPerHour: 120 } };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** Throws with a sentence that says what is wrong with it. `base` is the folder the file is in. */
export function readConfig(raw: unknown, base = process.cwd()): ResidentsConfig {
  const c = obj(raw), w = obj(c["world"]), m = obj(c["model"]), inner = obj(c["innerLife"]), price = obj(m["usdPerMillion"]);
  const money = (v: unknown, what: string) => { if (typeof v !== "number" || !(v >= 0) || !Number.isFinite(v)) throw new Error(`${what} has to be a number of dollars`); return v; };
  const need = (v: unknown, what: string) => { const s = str(v); if (!s) throw new Error(`${what} is missing`); return s; };
  const path = (p: string) => { const h = p.replace(/^~(?=[\\/]|$)/, homedir()); return isAbsolute(h) ? h : resolve(base, h); };
  const link = (v: unknown, what: string) => { const s = need(v, what); if (!/^https?:\/\//.test(s)) throw new Error(`${what} has to start with http:// or https://`); return s.replace(/\/$/, ""); };
  const count = (v: unknown, or: number, what: string) => { if (v === undefined) return or; if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new Error(`${what} has to be a number`); return v; };
  if (m["key"] !== undefined || w["token"] !== undefined) throw new Error("a key doesn't belong in this file. Use model.keyEnv or model.keyFile, and world.tokenFile or world.tokenEnv");
  const residents = (Array.isArray(c["residents"]) ? c["residents"] : []).map((x: unknown, i): Resident => {
    const r = obj(x), id = need(r["id"], `residents[${i}].id`);
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id)) throw new Error(`residents[${i}].id can only have small letters, digits, "-" and "_"`);
    const lines = (v: unknown) => (Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, 40), ways = lines(r["ways"]), knows = lines(r["knows"]);
    return { id, name: str(r["name"]) || id, who: need(r["who"], `residents[${i}].who`), ...(ways.length ? { ways } : {}), ...(knows.length ? { knows } : {}), ...(r["settled"] === true ? { settled: true } : {}) };
  });
  if (!residents.length) throw new Error("residents is empty");
  if (new Set(residents.map((r) => r.id)).size < residents.length) throw new Error("two residents have the same id");
  const tokenFile = str(w["tokenFile"]), tokenEnv = str(w["tokenEnv"]);
  if (residents.length > 1 && tokenFile && !tokenFile.includes("{agentId}")) throw new Error("world.tokenFile needs {agentId} in it: everyone has a key of their own");
  const each = count(m["perResidentPerDay"], 150, "model.perResidentPerDay");
  return {
    dataDir: path(need(c["dataDir"], "dataDir")),
    world: { url: link(w["url"], "world.url"), ...(tokenFile ? { tokenFile: path(tokenFile) } : {}), ...(tokenEnv ? { tokenEnv } : {}) },
    model: {
      url: link(m["url"], "model.url"), name: need(m["name"], "model.name"), ...(str(m["keyEnv"]) ? { keyEnv: str(m["keyEnv"]) } : {}), ...(str(m["keyFile"]) ? { keyFile: path(str(m["keyFile"])) } : {}),
      maxTokens: count(m["maxTokens"], 1200, "model.maxTokens"), perResidentPerDay: each, strangersPerDay: count(m["strangersPerDay"], Math.floor(each * 0.4), "model.strangersPerDay"), neighborsPerDay: count(m["neighborsPerDay"], Math.floor(each * 0.2), "model.neighborsPerDay"), perDay: count(m["perDay"], 1000, "model.perDay"),
      ...(m["usdPerDay"] === undefined ? {} : { usdPerDay: money(m["usdPerDay"], "model.usdPerDay") }),
      ...(m["usdPerMillion"] === undefined ? {} : { usdPerMillion: { in: money(price["in"], "model.usdPerMillion.in"), cached: money(price["cached"] ?? price["in"], "model.usdPerMillion.cached"), out: money(price["out"], "model.usdPerMillion.out") } }),
      extra: obj(m["extra"]),
    },
    residents, ...(str(c["owner"]) ? { owner: str(c["owner"]).slice(0, 40) } : {}),
    pulseSeconds: Math.max(1, count(c["pulseSeconds"], 3, "pulseSeconds")),
    innerLife: { ...INNER, ...inner, selfWake: { ...INNER.selfWake, ...obj(inner["selfWake"]) } },
  };
}
