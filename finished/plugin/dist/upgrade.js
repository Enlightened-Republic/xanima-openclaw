#!/usr/bin/env node

// src/upgrade-cli.ts
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// src/manifest-defaults.ts
var MANIFEST_CONFIG_DEFAULTS = {
  "agents": [
    "main"
  ],
  "allowAgentReset": false,
  "contextBudget": 2e3,
  "workingMemorySlots": 7,
  "spreadingActivationHops": 1,
  "activationThreshold": 0.1,
  "inhibitionStrength": 0.6,
  "recallTopK": 10,
  "bootstrapTopK": 15,
  "efDefault": 2.5,
  "retrievabilityFloor": 0.05,
  "consolidationTimeGateHours": 4,
  "consolidationEpisodeGate": 10,
  "pruneAfterDays": 90,
  "forgetting": "dormant",
  "procedures": true,
  "procedureVerifyAfter": 2,
  "currentTask": true,
  "taskFrameTtlHours": 48,
  "handoffDetection": true,
  "ingestionModel": "openrouter/deepseek/deepseek-v4-flash",
  "openRouterApiKey": "",
  "embeddingModel": "ollama/qwen3-embedding:0.6b",
  "llmExtractionEnabled": false,
  "llmExtractionMinImportance": 0.4,
  "skipSystemTurns": true,
  "systemTurnPatterns": [],
  "skillEvolution": false,
  "skillEvolveMinPatternCount": 5,
  "workspaceSkillsDir": "",
  "brainDocsDir": "",
  "curatedTierDedupe": true,
  "consolidationCron": "30 4 * * *",
  "consolidationCronEnabled": true,
  "personaOverrides": {},
  "brainMode": "local",
  "brainUrl": "http://127.0.0.1:18790",
  "sharedRecall": true,
  "remoteTimeoutMs": 2500,
  "autoAgents": false,
  "excludeAgents": [],
  "autoProvision": false,
  "rosterPollMs": 3e4,
  "beliefMetadata": true,
  "relativeTimeLabels": true,
  "selfStatus": true,
  "lowConfidenceThreshold": 0.4,
  "sleepBeliefReview": true,
  "decisionLedger": true,
  "decisionAutoExtract": true,
  "decisionLessonPromotion": false,
  "decisionBoost": 1.2,
  "intentDriftCheck": "sleep",
  "driftDays": 7,
  "goalTriggers": true,
  "soulExportProfile": "compact",
  "soulTokenBudget": 2e3,
  "soulMinFactConfidence": 0.6,
  "soulImportConfidence": 0.5,
  "soulMergeApplyTheirs": true,
  "soulPackageOnExport": false,
  "alignmentNoteMaxTokens": 60,
  "decisionDraftTtlDays": 14,
  "lessonMergeSimilarity": 0.86,
  "reflection": "off",
  "reflectionLlm": false,
  "reflectionWindowDays": 7,
  "openItemCapture": true,
  "openItemDraftTtlDays": 14,
  "openItemSurfacing": true,
  "commitmentNudges": true,
  "replayMaxChars": 1600,
  "metaToolMaxChars": 2400,
  "quarantine": "log",
  "focusDefaultTtl": 3,
  "rooms": true,
  "roomRecallMax": 3,
  "identityMirror": false,
  "identityTrustedTools": [],
  "outsideTools": [],
  "outsideCommands": []
};

// src/legacy-config.ts
var PLUGIN_ID = "xanima";
var LEGACY_PLUGIN_ID = "openwave";
var isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
function hasSettings(raw) {
  const inner = isObj(raw["config"]) ? raw["config"] : raw;
  return Object.entries(inner).some(([k, v]) => k !== "enabled" && k !== "hooks" && !(k in MANIFEST_CONFIG_DEFAULTS && JSON.stringify(v) === JSON.stringify(MANIFEST_CONFIG_DEFAULTS[k])));
}
function upgradeOpenwaveConfig(input, opts = {}) {
  const cfg = structuredClone(input);
  const notes = [];
  const plugins = isObj(cfg["plugins"]) ? cfg["plugins"] : cfg["plugins"] = {};
  const entries = isObj(plugins["entries"]) ? plugins["entries"] : plugins["entries"] = {};
  const old = isObj(entries[LEGACY_PLUGIN_ID]) ? entries[LEGACY_PLUGIN_ID] : null;
  const cur = isObj(entries[PLUGIN_ID]) ? entries[PLUGIN_ID] : null;
  let changed = false;
  if (!old) {
    notes.push("no plugins.entries.openwave block \u2014 nothing to migrate");
  } else if (cur && hasSettings(cur)) {
    notes.push("plugins.entries.xanima already has settings \u2014 left as is (not overwritten)");
  } else {
    const next = { ...cur ?? {} };
    next["enabled"] = old["enabled"] !== false;
    if (isObj(old["config"])) next["config"] = structuredClone(old["config"]);
    if (isObj(old["hooks"])) next["hooks"] = structuredClone(old["hooks"]);
    entries[PLUGIN_ID] = next;
    notes.push(`copied plugins.entries.openwave \u2192 plugins.entries.xanima (${Object.keys(isObj(old["config"]) ? old["config"] : {}).length} config keys)`);
    changed = true;
  }
  if (old && old["enabled"] !== false) {
    old["enabled"] = false;
    notes.push("disabled plugins.entries.openwave (kept for rollback; re-enable it and disable xanima to roll back)");
    changed = true;
  }
  const xe = entries[PLUGIN_ID];
  if (opts.rewriteDataPaths && isObj(xe) && isObj(xe["config"])) {
    const conf = xe["config"];
    for (const [k, v] of Object.entries(conf)) {
      if (typeof v !== "string" || !/[\\/]\.sharpwave([\\/]|$)/.test(v)) continue;
      const next = opts.rewriteDataPaths(v);
      if (next && next !== v) {
        conf[k] = next;
        notes.push(`plugins.entries.xanima.config.${k}: ${v} \u2192 ${next}`);
        changed = true;
      } else notes.push(`plugins.entries.xanima.config.${k} still points at ${v} (target under .xanima not found; run xanima-server migrate first)`);
    }
  }
  for (const listKey of ["allow", "deny"]) {
    const list = plugins[listKey];
    if (Array.isArray(list) && list.includes(LEGACY_PLUGIN_ID) && !list.includes(PLUGIN_ID)) {
      list.push(PLUGIN_ID);
      notes.push(`added "xanima" to plugins.${listKey} (kept "openwave")`);
      changed = true;
    }
  }
  return { changed, config: cfg, notes };
}

// src/upgrade-cli.ts
function expandHome(p) {
  return p === "~" || p.startsWith("~/") || p.startsWith("~\\") ? homedir() + p.slice(1) : p;
}
function main(argv) {
  let file = process.env["OPENCLAW_CONFIG_PATH"] ?? join(process.env["OPENCLAW_STATE_DIR"] ?? join(homedir(), ".openclaw"), "openclaw.json");
  let write = false;
  let dataPaths = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--config") file = argv[++i] ?? file;
    else if (a === "--write") write = true;
    else if (a === "--data-paths") dataPaths = true;
    else if (a === "-h" || a === "--help") {
      process.stdout.write("usage: xanima-openclaw-upgrade [--config <openclaw.json>] [--write] [--data-paths]\n");
      return 0;
    } else {
      process.stderr.write(`unknown argument ${a}
`);
      return 2;
    }
  }
  if (!existsSync(file)) {
    process.stderr.write(`no OpenClaw config at ${file}
`);
    return 2;
  }
  const raw = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  let json;
  try {
    json = JSON.parse(raw);
  } catch {
    process.stderr.write(`${file} is not plain JSON (comments / JSON5?). Upgrade by hand: copy plugins.entries.openwave to plugins.entries.xanima and set plugins.entries.openwave.enabled=false.
`);
    return 2;
  }
  const r = upgradeOpenwaveConfig(json, dataPaths ? { rewriteDataPaths: (p) => {
    const next = p.replace(/([\\/])\.sharpwave(?=[\\/]|$)/, "$1.xanima");
    const probe = expandHome(next.replace(/\{agentId\}.*$/, ""));
    return existsSync(probe) ? next : null;
  } } : {});
  for (const n of r.notes) process.stdout.write(`- ${n}
`);
  if (!r.changed) {
    process.stdout.write("nothing to change\n");
    return 0;
  }
  if (!write) {
    process.stdout.write("dry run: re-run with --write to apply (a backup is made first)\n");
    return 0;
  }
  const backup = `${file}.pre-xanima-${(/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-")}.bak`;
  copyFileSync(file, backup);
  writeFileSync(file, JSON.stringify(r.config, null, 2) + "\n");
  process.stdout.write(`written ${file}
backup  ${backup}
`);
  return 0;
}
process.exitCode = main(process.argv.slice(2));
