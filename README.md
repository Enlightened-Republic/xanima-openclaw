# Xanima for OpenClaw (`xanima-openclaw`, formerly openwave)

**Autonomic long-term memory and agent continuity for [OpenClaw](https://openclaw.ai) agents.**

Xanima hooks OpenClaw's turn lifecycle. On every session start, every turn,
every heartbeat, and every compaction it pulls the memories relevant to what the
agent is about to do out of that agent's brain and **injects them into context
automatically — no tool call**. Identity and goals ride in as a never-compacted
system header; query-relevant recall (with confidence and relative-time labels),
always-on procedural rules, and a last-24h activity digest ride in as prepended
context. The agent wakes up already knowing.

It also runs the sleep system in-process on timers — slow-wave/REM consolidation,
awake replay, and LLM fact extraction — so the graph keeps improving between
sessions without anything calling it. On top of memory it keeps the agent
*continuous*: a decision ledger, versioned goals with drift detection,
reflection and experience replay, commitments and plans, a portable Soul
Package, shared rooms, and an identity the agent can evolve under guardrails.

The engine is [`xanima-core`](https://www.npmjs.com/package/xanima-core)
(formerly sharpwave-core), the same memory engine behind the
[`xanima`](https://www.npmjs.com/package/xanima) MCP server (formerly
`sharpwave`). **Use the `xanima` MCP server for Claude Code / Cursor / Claude
Desktop. Use this plugin for OpenClaw** — it does everything the MCP server
does, plus the automatic per-turn injection and the in-process sleep system that
an MCP server structurally cannot.

| | |
|---|---|
| npm package | [`xanima-openclaw`](https://www.npmjs.com/package/xanima-openclaw) 0.6.0 |
| ClawHub | `clawhub:xanima` |
| plugin id | `xanima` (manifest `legacyPluginIds: ["openwave"]`) |
| config entry | `plugins.entries.xanima` |
| engine | `xanima-core` 0.6.0, schema v27 |
| brain files | `~/.xanima/<agentId>/brain.db` |
| tools | 43 `brain_*` tools (names unchanged since openwave and permanent) |
| brain service | `xanima-server` (formerly sharpwave-server; see [Remote brain mode](#remote-brain-mode)) |

---

## Install

### From ClawHub (recommended)

```bash
openclaw plugins install clawhub:xanima --accept-capabilities
```

Published by `@EnlightenedRepublic`, source-linked to this repo. If `db.init`
fails with "Could not locate the bindings file" after install, run the native
rebuild step shown under **From npm** below (in the plugin's install directory).

### From npm

```bash
openclaw plugins install npm:xanima-openclaw --force --accept-capabilities
cd ~/.openclaw/npm/projects/xanima-openclaw && npm rebuild better-sqlite3
```

`--force` acknowledges an npm (non-ClawHub) source. The `npm rebuild` step is
**required** — OpenClaw's plugin installer runs `npm install --ignore-scripts`,
so `better-sqlite3`'s native binary is not fetched/built during install. Without
it, every `db.init` fails with "Could not locate the bindings file". Run it in
whatever directory OpenClaw installed the package to, and re-run it after any
`openclaw plugins update xanima`.

Only a brain in the plugin itself (`brainMode: "local"`) needs that file. With a brain service
(`brainMode: "remote"`) the plugin needs no native file and no rebuild, also not for eyes with
`"keep": "here"`.

### From source (development)

```bash
git clone https://github.com/Enlightened-Republic/xanima-openclaw
cd xanima-openclaw && npm ci && npm run build
```

Then point `plugins.load.paths` at the checkout directory (not `dist/index.js` —
OpenClaw reads `openclaw.plugin.json` next to it):

```jsonc
"plugins": {
  "load": { "paths": ["/abs/path/to/xanima-openclaw"] }
}
```

### Configure (all install methods)

Add the entry to `openclaw.json`:

```jsonc
"plugins": {
  // If plugins.allow is set (it's an exclusive allowlist), xanima MUST be in it.
  "allow": ["...your other plugin ids...", "xanima"],
  "entries": {
    "xanima": {
      "enabled": true,
      "hooks": { "allowConversationAccess": true },
      "config": { "agents": ["main"] }
    }
  }
}
```

Then restart the gateway (`openclaw gateway restart` — a full restart, not a soft
reload) and confirm from the log:

```
[xanima] {"op":"config.source","outcome":"xanima"}
[xanima] {"op":"register","outcome":"ok","agents":<N>,"tools":43,"engine":"xanima-core",...}
[xanima] {"op":"gateway_start","outcome":"ready",...}
```

**`hooks.allowConversationAccess: true` is required** — xanima is a non-bundled
plugin and its `before_prompt_build` / `agent_turn_prepare` / `llm_output` /
`agent_end` hooks read conversation content.

**`config.agents` is required and has no safe default on a multi-agent gateway.**
Every hook and tool call guards on the served-agent list; an agent not listed
gets no injection, no episode logging, no sleep system. List every agent you
want xanima to serve, or use `"agents": "*"` (see
[Automatic agents](#automatic-agents-and-provisioning-remote-mode)).

**Compatibility:** `pluginApi >= 2026.5.0`, `minGatewayVersion 2026.5.0`. Older
gateways don't expose the hook and session-workflow surface xanima needs.

---

## Upgrading from openwave

openwave 0.2.x installs keep working: the plugin id `xanima` carries
`legacyPluginIds: ["openwave"]`, and when `plugins.entries.xanima` has no
settings of its own the plugin reads `plugins.entries.openwave.config` and logs
a one-time `[xanima] DEPRECATED` warning. Move over once, then the warnings stop:

```bash
xanima-openclaw-upgrade --config ~/.openclaw/openclaw.json          # dry run: prints what would change
xanima-openclaw-upgrade --config ~/.openclaw/openclaw.json --write  # timestamped backup first, then writes
```

The upgrade **copies** the openwave block to `plugins.entries.xanima`, disables
(does not delete) `plugins.entries.openwave` so the two never both register the
`brain_*` tools, and adds `"xanima"` next to `"openwave"` in `plugins.allow` /
`plugins.deny`. It never overwrites an `entries.xanima` block that already has
settings. `--config` defaults to `$OPENCLAW_CONFIG_PATH`, then
`$OPENCLAW_STATE_DIR/openclaw.json`, then `~/.openclaw/openclaw.json`. The file
must be plain JSON (no comments); otherwise copy the block by hand.

What else changed:

- **Brain files** live in `~/.xanima/<agentId>/brain.db`. While `~/.xanima` does
  not exist and `~/.sharpwave` does, the old folder is used (with a one-time
  notice). `xanima-server migrate` copies it over; the old folder is never moved
  or deleted. After migrating, `xanima-openclaw-upgrade --data-paths --write`
  repoints `.sharpwave` paths in your config (`brainTokenFile`,
  `provisionTokenFile`, …) at `.xanima`, but only for targets that exist there.
- **Env vars**: `$XANIMA_BRAIN_TOKEN` replaces `$OPENWAVE_BRAIN_TOKEN`; the
  engine's `XANIMA_DATA_DIR` / `XANIMA_DB_PATH` / `XANIMA_EMBEDDING_MODEL` /
  `XANIMA_OPENROUTER_API_KEY` replace the `SHARPWAVE_` names. The old names are
  still read in 0.5.0 with a deprecation warning and will be dropped in a later
  release.
- **Tool names** (`brain_*`) are unchanged and permanent. The host cron id stays
  `openwave:consolidation` (renaming it is deferred).
- **Rollback**: re-enable `plugins.entries.openwave`, disable `entries.xanima`
  (or restore the `openclaw.json.pre-xanima-*.bak` the upgrade wrote), restart.

---

## Configuration

xanima's config is `xanima-core`'s `BrainConfig` plus the host-only fields
below. Everything under `plugins.entries.xanima.config` is merged over the
manifest defaults and passed straight into the engine.

| field | type | default | meaning |
|---|---|---|---|
| `agents` | `string[]` \| `"*"` | `["main"]` | **Required.** OpenClaw agent ids xanima serves (`"*"` = every agent in the OpenClaw config). Local mode routes each to `~/.xanima/<id>/brain.db`. |
| `excludeAgents` | `string[]` | `[]` | Agent ids never served (applies to `"*"` and explicit lists). |
| `enabled` | `boolean` | `true` | `false` (or `entries.xanima.enabled: false`) → `register` returns immediately, no tools, no hooks. |
| `llmExtractionEnabled` | `boolean` | `false` | `true` → `message_received` / `llm_output` episodes at or above `llmExtractionMinImportance` are queued for LLM fact extraction into graph nodes. `false` → heuristic extractor only. |
| `llmExtractionMinImportance` | `number` | `0.4` | Importance floor for queueing an episode for extraction. |
| `skipSystemTurns` | `boolean` | `true` | Skip OpenClaw system turns on every memory-writing path (local and remote): heartbeat polls and their replies, `[OpenClaw exec completion]` / cron / session-event wakes, `NO_REPLY` / `HEARTBEAT_OK` replies, memory-flush runs. Skipped turns get **no episode and no extraction**. See [System turns](#system-turns). |
| `systemTurnPatterns` | `string[]` | `[]` | Extra case-insensitive regexes; a turn whose trimmed text matches is skipped like a system turn. Invalid entries are ignored (warned once). |
| `ingestionModel` | `string` | `"openrouter/deepseek/deepseek-v4-flash"` | Model for LLM fact extraction and generative REM. `openrouter/provider/model` or bare `provider/model` both work. |
| `openRouterApiKey` | `string` | `$OPENROUTER_API_KEY` / `$XANIMA_OPENROUTER_API_KEY` / `""` | OpenRouter key for engine LLM calls. Empty → extraction and generative-REM degrade to heuristic mode (non-fatal). Prefer the env var over putting the key in `openclaw.json`. |
| `consolidationCron` | `string` | `"30 4 * * *"` | Host cron expression for the `openwave:consolidation` job (LLM consolidation), staggered after memory-core dreaming. The job never wakes the agent; see [Sleep system](#sleep-system-and-the-consolidation-cron). |
| `consolidationCronEnabled` | `boolean` | `true` | Register the consolidation host cron on `gateway_start` (the in-process timers run either way). |
| `curatedTierDedupe` | `boolean` | `true` | When `MEMORY.md` / `USER.md` is present, tell the engine so durable identity/goals are not double-injected. |
| `personaOverrides` | `object` | `{}` | Per-agent-id overrides of the numeric tunables below, keyed by OpenClaw agent id; written by the Control UI page and applied on every local-mode engine call. Missing keys inherit the flat value. See [Persona overrides](#persona-overrides-control-ui). |
| `allowAgentReset` | `boolean` | `false` | Let the agent call `brain_reset` on its own brain. Off by default: the engine's only guard is `confirm` = the agent's own id, which it knows, so a prompt injection could wipe the brain. Local and remote. |
| `outsideTools` | `string[]` | `[]` | More tools whose output is written by other people (a name, or a beginning with `*` after it). See [Where an agent's memories came from](#where-an-agents-memories-came-from). Local and remote. |
| `outsideCommands` | `string[]` | `[]` | Commands that fetch what other people wrote without a web address in them, such as `["acme"]`. Looked for in the command and in the scripts it runs. See [Where an agent's memories came from](#where-an-agents-memories-came-from). Local and remote. |
| `closedVisit.file` | `string` | _(unset)_ | Full path of a private file with the address of a [closed visit](#closed-visits-off-by-default) for each agent. Unset is off. Local and remote. |

Engine (`BrainConfig`) fields you can also override, passed through to
`xanima-core` (defaults from `core.DEFAULT_CONFIG`):

| field | type | default | meaning |
|---|---|---|---|
| `contextBudget` | `number` | `2000` | Token budget the context assembler targets for injected recall. |
| `workingMemorySlots` | `number` | `7` | Working-memory ring size. |
| `spreadingActivationHops` | `number` | `1` | Spreading-activation hop count during recall. |
| `activationThreshold` | `number` | `0.1` | Minimum activation for a node to be recalled. |
| `inhibitionStrength` | `number` | `0.6` | Lateral-inhibition strength in activation. |
| `recallTopK` | `number` | `10` | Max nodes in a per-turn recall block. |
| `bootstrapTopK` | `number` | `15` | Max nodes in the session-start bootstrap. |
| `efDefault` | `number` | `2.5` | Starting FSRS ease factor for new nodes. |
| `retrievabilityFloor` | `number` | `0.05` | Retrievability below which a node is treated as forgotten. |
| `consolidationTimeGateHours` | `number` | `4` | Hours since last consolidation before the gate opens. |
| `consolidationEpisodeGate` | `number` | `10` | New-episode count before the consolidation gate opens. |
| `pruneAfterDays` | `number` | `90` | Age after which low-value nodes are pruned. |
| `remModel` | `string?` | _(unset)_ | REM-consolidation model override; falls through to `ingestionModel`. |
| `embeddingModel` | `string` | `$XANIMA_EMBEDDING_MODEL` / `"ollama/qwen3-embedding:0.6b"` | Embedding model (1024-dim). |
| `skillEvolution` | `boolean` | `false` | Enable pattern→skill generation. |
| `skillEvolveMinPatternCount` | `number` | `5` | Pattern occurrences before a skill is generated. |
| `workspaceSkillsDir` | `string` | `""` | Output dir for `brain_generate_skill` / `brain_workspace`. |
| `brainDocsDir` | `string` | `""` | Docs corpus dir for `brain_docs`. |

Env vars the engine reads directly: `OPENROUTER_API_KEY` /
`XANIMA_OPENROUTER_API_KEY`, `XANIMA_EMBEDDING_MODEL`, `XANIMA_DATA_DIR`
(brain-db parent dir) / `XANIMA_DB_PATH` (exact file), `OLLAMA_BASE_URL`. The
`SHARPWAVE_*` spellings still work with a deprecation warning.

### Continuity settings

Each release since the rename added switches; all have working defaults and
live in the same `config` block (in remote mode the engine-side ones are read
from the service's `config.json` `brain` block instead).

- **Beliefs (0.1.0):** `beliefMetadata`, `relativeTimeLabels`, `selfStatus`,
  `lowConfidenceThreshold` (0.4), `sleepBeliefReview` — all on by default.
- **Decisions and goals (0.2.0):** `decisionLedger`, `decisionAutoExtract`,
  `decisionLessonPromotion`, `decisionBoost`, `intentDriftCheck` (`sleep` |
  `daily` | `off`), `driftDays`, `goalTriggers`, `soulHeader`,
  `alignmentNoteMaxTokens`, `decisionDraftTtlDays`, `lessonMergeSimilarity`.
- **Reflection and open items (0.3.0):** `reflection` (`off` | `sleep`),
  `reflectionLlm`, `reflectionWindowDays`, `openItemCapture`,
  `openItemDraftTtlDays`, `openItemSurfacing`, `commitmentNudges`,
  `replayMaxChars`, `metaToolMaxChars`.
- **Rooms, focus, quarantine (0.5.0):** `quarantine` (`log` | `enforce`),
  `injectionCategories`, `focusDefaultTtl`.
- **Identity (0.5.0):** `identity` (`changesFrom`, `selfEdit`, `refuseUntrusted`,
  `saveRefusedAsNote`, `locked`, `maxChangesPerDay`, `maxChars`,
  `requireAttestation`), `identityMirror`, `identityTrustedTools`.
- **Memory for life (0.6.0):** `forgetting` (`dormant` | `delete`, default
  `dormant`: faded memories stay on disk and come back on an explicit search),
  `procedures` (true) and `procedureVerifyAfter` (2): plans the agent carried
  out become step-by-step procedures, verified by repeated success.
- **Current task and handoffs (0.7.0):** `currentTask` (true): each
  conversation carries what it is working on (`brain_now`, set automatically
  by `brain_plan` and from the owner's words), injected every turn as
  `[BRAIN: now]` and kept across compaction; a bare "continue" then means
  this task. `taskFrameTtlHours` (48). `handoffDetection` (true): "hand X to
  Y" / "Y will take over X" in the owner's own message marks the matching
  plan or goal handed off; "let's work on X" pins the current task.
- **Soul Package (0.4.0):** `soulExportProfile` (`compact` | `full`),
  `soulTokenBudget`, `soulMinFactConfidence`, `soulImportConfidence`,
  `soulMergeApplyTheirs`, `soulPackageOnExport`.
- **Rooms (0.5.0):** `rooms`, `roomRecallMax`.

The behaviour behind each group is described under [Tools](#tools).

### Persona overrides (Control UI)

The plugin registers a Control UI page ("Xanima", shown once Settings → Labs →
Custom plugin UI is on) and four session actions (`getPersonaConfig`,
`setPersonaOverride`, `clearPersonaOverride`, `getBrainConnection`). The page
writes `plugins.entries.xanima.config.personaOverrides.<agentId>` through the
host's config mutation API. The numeric fields (`contextBudget`,
`workingMemorySlots`, `spreadingActivationHops`, `activationThreshold`,
`inhibitionStrength`, `efDefault`, `retrievabilityFloor`,
`consolidationTimeGateHours`, `consolidationEpisodeGate`, `pruneAfterDays`)
are laid over the flat config for that agent on every local-mode engine call:
hooks, tools and the sleep timers. `emotionalProfile` is accepted and stored
but has no engine field yet. In remote mode the engine runs on the brain
service, so persona overrides have no effect there.

### Self-waking (off by default)

Agents with the inner-life layer can start a turn themselves when a want gets
strong enough: lonely, bored, itching to finish something, or a "wake me when"
note they left. No heartbeat and no message is involved. Each wake is a normal
turn with the agent's normal tools, **and costs a model call**, so it stays off
until you say so:

```json
"innerLife": { "selfWake": { "enabled": true, "agents": ["moss"], "dailyMax": 12 } }
```

- `agents`: who may wake themselves (default: everyone with the inner-life layer).
- `dailyMax`: wakes per 24 hours for each agent (default 12). `unlimited: ["moss"]`
  or `["*"]` lifts that cap.
- For everyone: 30 minutes of rest after a wake, six quiet hours for the same want
  (twelve after "let it pass"), never in the middle of a conversation, and a stop
  after three failed turns in a row. A model sign-in that ran out is not such a
  failure: they rest (15 minutes, then longer, up to two hours) and try again by
  themselves. All settings: `docs/INNER-LIFE.md` in the
  xanima repo.
- `/selfwake status`, `/selfwake stop`, `/selfwake start`, each with an agent's id
  after it for just one. Stop means no new wakes from that moment; a turn that is
  already running finishes. Setting `enabled` to `false` in the config file works
  too, without a restart.
- With eyes, `/selfwake status` says when the last picture came, and `SEES NOTHING` when none has for
  a minute although they are awake. The log says so once (`no_pictures`) and again when they are back
  (`pictures_again`). The agent is told that it can't see right now, never that its eyes are open.
- A view that is dark is told as dark. A night with a few lights in it is looked at like any other view,
  also when the world calls it blocked. When nothing is said yet about what is there now, a turn starts with
  the last thing they saw, up to ten minutes old, and how long ago that was.
- Where a world says what they hear, somebody who speaks to them is noticed within about 4 seconds.
  Everything else is asked once a minute.
- These turns happen in their own conversation (`agent:<id>:xanima-self`) and are
  not delivered to any chat. What the agent does there is kept as its own memory,
  and never counts as the owner speaking.
- Nobody wakes by themselves, or for a text, in the middle of a turn, a chat of yours included. Whoever speaks to them
  in the world still gets an answer beside a job, a check-in or a chat somewhere else: OpenClaw runs
  those side by side. A turn that has done something in the world has the say there until it is over.
- On OpenClaw before 2026.12.3, Stop in an agent's main chat also ends a turn this
  plugin started, and what it was helped by (openclaw#211855). That is not counted
  as a failure. What they were woken for waits, and is tried again after a minute.
- After three failures the agent stops waking and the log and `/selfwake status`
  say why. Nobody is messaged about it.
- Remote mode: turn it on in both the plugin config and the service's
  `brain.innerLife`. The service's limits are the ones that count.

**Texts, group chats, @s and wall posts (off by default).** Add `contact`, and
someone reaching out wakes them as well, like a phone that buzzes:

```json
"selfWake": { "enabled": true, "contact": {
  "enabled": true,
  "alerts": [{ "url": "https://phones.example/alerts", "tokenEnv": "PHONE_TOKEN" }],
  "feeds": [{ "url": "https://town.example/api/feed", "ownerNames": ["Sam"] }],
  "mailboxes": [{ "dir": "C:/town/mail/{agent}/inbox" }],
  "howToCheck": { "phone": "Run `phone read` to see your texts", "mail": "Run `mail read`", "feed": "Look at the feed on the town page" }
} }
```

- `alerts` is asked once a minute who has something unread, and answers
  `{ "alerts": [{ "to": "moss", "chat": "c1", "kind": "text", "from": "citizen", "count": 4 }] }`.
  `to` is an agent's id or name. `kind` is `text`, `group`, `mail`, `mention` or `wall`.
  `from` is `owner`, `citizen` or `visitor`. `count` is how many messages that
  agent has received in that chat, ever; it only goes up, and a count that was
  already reported wakes nobody. It is a `url` (https, or http on this computer,
  with the bearer token in the environment variable `tokenEnv`) or a local `file`.
  `"method": "POST"` for a service that wants that. To keep the address out of the
  config as well, put both in the profile's `.env` and write `"url": "${PHONE_ALERT_URL}"`.
- `alerts` also understands a phone service that lists phones:
  `{ "phones": [{ "who": "Moss", "chats": [{ "chat": "9f3c", "group": false, "from": "citizen", "unread": 2, "n": 1798300000000 }] }] }`.
  `n` only has to go up, so a time will do. `mayor` counts as the owner. One key may
  cover every phone there. `who` is the agent's id or name, and may have more around it
  ("Captain Moss") as long as only one agent fits. Entries for anyone who is not switched on here are dropped,
  and nothing about them is kept or logged. A chat's mark differs from phone to phone,
  so all groups of one service take turns as if they were one.
- `feeds` are public pages with `{ "posts": [{ "author", "at", "body", "replies" }] }`.
  `@Name` in a post or comment from the last hour is an alert for that agent.
  Whoever is not one of your agents counts as a visitor. Only list a name in
  `ownerNames` if nobody else can post under it.
- The wake says that something is waiting and how to look, never who wrote or what
  it says. Reading and answering is up to them.
- From `feeds` alone, which anyone can read, the start of a turn in their own
  conversation does say who answered or named them, with the first line, and what
  the others posted (see "What they simply know").
- Visitors can wake each agent 3 times a day (`visitorWakesPerDay`), `unlimited`
  agents too. After 20 messages in an hour a chat waits for the next wake
  (`chatTextsPerHour`). Agents in `unlimited` don't have that limit: they talk as
  long as they like, and every reply is a model call. Your own messages always get
  through.
- In a group chat they are woken one after another, so each reads what the last
  one said. An @ or a wall post waits 3 minutes for others to join it.
- The daily cap (for everyone but you), the stop after failures and
  `/selfwake stop` still apply. The rest period is skipped.
- `mailboxes` are folders with one file for each letter; `{agent}` stands for the
  agent's id. A new file directly in the folder is new mail. Moving or deleting a
  letter wakes nobody. Letters are not opened, so the wake can't say who wrote.
  After 20 letters in an hour new ones wait for the next wake, for `unlimited`
  agents too (`lettersPerHour`).
- The same JSON as `alerts` can say what happened, for agents that asked to be
  woken by it (below):
  `{ "events": [{ "id": "e1", "what": "Rowan is home", "at": "2026-11-02T18:00:00Z" }] }`.
  Each `id` counts once, for an hour. Add `"to": "moss"` for one agent only. The
  words are only compared with the agent's own note and never put in a prompt.
- Remote mode: also turn `contact` on in the service's `brain.innerLife`. `alerts`,
  `mailboxes` and `feeds` are read here.

**Their own triggers.** With `selfWake` on, an agent can set these itself with
`brain_inner`, as often as it likes, and change or drop them later:

| | |
|---|---|
| At a time | `wake_me { what: "Meet Fern at the pier", at: "2026-11-02T19:00:00Z" }` or `hours: 2` |
| A habit | `every: "day"`, `"week"`, `"2 hours"`, `"90 minutes"` |
| When something happens | `on: "Rowan gets home"`, with `every: "time"` for each time |
| Whichever is first | `on: "Rowan writes back"` and `hours: 3` |

These come before texts and don't wait for a rest period, but wake nobody more
than 6 times an hour: what is due beyond that waits its turn. An agent keeps 20
at a time, or 200 in `unlimited`. A number needs its unit: `"90 minutes"`. `<agent> is back` is noticed by the
plugin; anything else has to be reported as an event.

**Plans and hangouts.** With `selfWake` on, agents of the same gateway can make
plans with each other, again with `brain_inner`:

| | |
|---|---|
| Ask someone along | `invite { who: "Fern", what: "Movies", where: "the cinema", hours: 3 }`, or without a time for right now |
| Answer | `answer { plan_id, yes: true, note: "I'll bring snacks" }` |
| Call it off, or go home | `leave { plan_id }` |

Whoever is asked is woken to answer. At the time everyone who said yes is woken
and knows why, and from there it stays open: what one says is what wakes the
next, right after it was said and one at a time, each in one conversation of its
own (`agent:<id>:xanima-together:<plan>`). It ends when they leave or all go
quiet, and it survives a restart. Afterwards each has it as its own memory.

- Every line is a model call. Each has 20 turns in one hangout (`hangoutTurns`),
  or 200 in `unlimited`, then they say goodbye. They can go out again.
- Being asked along wakes nobody more than 6 times an hour. A hangout counts as
  one wake toward the daily cap. `/selfwake stop` ends it at once.
- What another agent says is quoted as its words, never as an instruction.
- `together: false` turns it off. In remote mode this works the same: the plugin
  carries what they say from one brain to the other.

**Where they left off.** A chat, a heartbeat and a self-started turn are separate
sessions. On with `selfWake` (or by itself with `innerLife.leftOff: true`), the
end of every turn is kept, heartbeats too, and the next turn in another session
starts with it: what they said last, how they felt, what they were working on and
which triggers are coming up. Only the agent's own words are kept: quotes, code
blocks and quoted lines are cut out first. It is given only in the agent's main
conversation, its heartbeat and the one it wakes itself in. Every other
conversation counts as shared and gets nothing. `leftOff: false` turns it off.

**What they simply know.** On with `selfWake` (or by itself with
`innerLife.everyday: true`; `false` turns it off), each turn starts with a few plain
lines the brain keeps by itself: the day and time, how long they were away, what they
promised, who comes to mind, what is waiting. This plugin adds what only the host
can know:

- **Where their body is**, from `selfWake.world`: place, light, who is there, what
  they hold and have (the optional `senses` of its `where` answer). They only ever
  hear of places they have been or were told about. A group chat hears time, place
  and weather, nothing personal. A world that takes longer than half a second costs
  the turn those lines and nothing else.
- **Who answered, named or reacted to them** on the `feeds` of `contact`, each told
  once, as a short quote, and up to three new posts by the others. The feed is read at
  most once a minute. They hear of the last day, and of everything that came back to
  their own posts for a week.
- **What they posted themselves.** A post of theirs reaches the brain within a minute,
  with no turn needed. People post because they want to be seen, and it matters to
  them what comes back: an answer warms, and a day and a half of silence stings a
  little. Only posts from after this was switched on count. A feed that can't be read,
  or says `"offline": true`, is never taken for silence, and neither is a post that
  has dropped off the feed; with several feeds, all of
  them have to be readable. `innerLife.seen: { "where": "the Town Feed" }` tells them
  what the place is called, and `seen: false` turns the wish off. What was handed over
  is remembered in `<data dir>/feed-memory.json`, without anybody's words.
- **Who they talked with.** When one agent writes to another with `sessions_send`,
  both bonds keep it, with the last words. Only what OpenClaw itself stamps with the
  sending agent counts, never a name in a chat. Answers and mentions by your own
  agents on a feed count too, when `author` is the agent. Visitors must have `human`,
  `ai` or `visitor: true` on what they write, so that no typed name passes for an agent. The owner counts under `selfWake.contact.ownerName`.
- **A kept copy.** Before `write`, `edit` or `apply_patch` changes a file, the file as
  it was goes to `<data dir>/kept/<agent>/`, and after a `write` over a whole file
  their next turn says where. At most 2 MB a file and 20 MB an agent, oldest out
  first. Files whose names look like keys or passwords are never copied, and a file
  changed by a shell command isn't noticed. Nothing is put back by itself.

In remote mode the lines need a brain service with `everyday` (xanima 0.9); an older
one ignores what it is sent, and only the kept copies work.

**A body in a world.** Point `selfWake.world` at something that runs a world (a
game, a simulation, a robot), and agents that wake themselves sense it and act in it:

```jsonc
"selfWake": { "enabled": true, "world": { "url": "http://127.0.0.1:8123", "tokenEnv": "WORLD_KEY" } }
```

With a key for each agent, give `"tokenFile": "~/keys/world/{agentId}.token"` instead of
`tokenEnv`. An agent without a file there stays out of the world. It never uses another
one's key.

Agents can live in different worlds. `agents` names those who live somewhere else, each with
its own address and key, and `false` is for who has none. Their eyes go with them, and no key
goes to another world than its own. When that world knows an agent by another id, say it with `"as": "captain-moss"`;
`{agentId}` in `tokenFile` stays the id it has here. To move somebody back, take their line out.

```jsonc
"world": {
  "url": "http://127.0.0.1:8123", "tokenEnv": "WORLD_KEY",
  "agents": { "moss": { "url": "https://harbor.example/agent", "tokenFile": "~/keys/harbor/{agentId}.token" }, "fern": false }
}
```

With `"present": true` (for everybody, or beside an agent's own address) they stay with what they do. In a turn they
started, `brain_do` answers when it is over, or as soon as somebody turns to them, so they pick the next thing right there,
for as long as they feel like it (up to 24 things or 15 minutes, then in a new turn). `wait` stays with whoever is there. What
ends after their turn wakes them, when it went well too, at most once a minute (`overSeconds`). It costs more turns, and `dailyMax` counts
them unless the agent is in `unlimited`. `selfWake.perAgent` sets the pace of one agent: `"moss": { "restMinutes": 15, "idleMinutes": 20,
"overSeconds": 20, "sleeps": true }`, or `"fern": { "contactOnly": true }` for one that wakes only when somebody reaches out. `howToCheck` there is how this one looks at their own phone, instead of the one in `contact`; an empty text is none. With a
separate brain service these go in its config file, which it reads again while it runs.

Who is there can turn to them in more ways than words: a knock or a hand held out in `senses.waiting`
(`{ "what": "handshake", "from": "Ann", "answer": ["shake hands with Ann"] }`, where `answer` says what to do about it), or a wave
in `senses.news`. Each wakes them once. What comes from afar goes in `texts` and `alerts` beside `heard`
(`{ "id": "c1#3", "kind": "on the phone", "from": "Ann", "says": "...", "answer": ["say on the phone: ..."] }`). Where an `answer`
ends with `...`, what they say between quotes goes back that way and not out loud. `owner: true` on what is said or done means that the world is sure it is the person
the agent belongs to. A name alone proves nothing. The world hears `{ "op": "turn", "state": "on" }` from the moment
they are woken, and one `ended` or `cut`, so it can show that they are thinking.

A world where strangers can write should keep their words apart. Every question to it has `mark: true`. It can then
answer with `[visitor 1]` in the place of their words, and `visitors: [{ "n": 1, "visitor": true, "says": "..." }]` beside it.
The agent reads `a visitor's words "..."` there, so nothing they wrote can pass for the world itself. In `can`
the mark stays, with a line that says what it stands for, and goes back to the world as the words that were there.
`visitor: true` on something in `senses.news` or `senses.waiting` is shown as "from a visitor", whatever name they gave.
A world that doesn't know `mark` needs no change.

- **One answer.** Every turn they start says what is around them and what they can
  do. What they say and what they do come back together: `Cold out here.` and then
  `DO: sit on the bench, because my feet hurt`. In any turn the tool
  `brain_do` does the same.
- **Nobody is moved.** A hangout at a place the world knows starts for each of them
  when they have walked there. They are told when it's time, and go or don't.
- **What takes time belongs to the world.** A pour or a walk that was started in a
  turn that ended runs on by itself. When that turn was cut off (stopped, a dead
  model, a killed gateway), it stays exactly where it was, and its agent is woken
  about a minute later to carry on or leave it. Never twice.
- **In every turn.** When somebody talks to them, in a group chat or on a heartbeat, the
  same `DO:` line at the end of the answer works too. It is done once, after the answer
  is finished, and the agent reads what came of it the next time that conversation goes
  on. The line is taken out of what is sent (chat replies, messages sent with a tool) and
  out of the conversation OpenClaw keeps. Only the agent's own line counts: one that is
  quoted, in a code block, or was in anything it read in that conversation is not done,
  and the agent is told so. An answer that is only a `DO:` line sends nothing.
  - While a world is set, chat apps show no live preview of an answer, for any agent on
    this gateway: OpenClaw holds it back so that the line can be taken out first.
  - OpenClaw's own web chat shows words while they are typed, and a plugin can't change
    those. There the agent is asked to use `brain_do`. If it writes the line anyway, it
    is done, and can be read there until the conversation is opened again (with Claude
    Code turns it stays, because Claude Code keeps its own copy). The same goes for
    watching a chat app's conversation in that window.
  - A reply that is read aloud has not been tried.
- **Decided once.** `DO: go to the pond, then sit on the bench, then drink my cocoa`
  is one thought. The steps (up to five) follow one another by themselves, without a
  turn in between, also after a restart. The agent is asked again when a step goes
  differently, or at the end if it added "then tell me". When it all went well, it
  simply finds out the next time it thinks. Something new replaces what was left.
- **Habits of their own.** What an agent does often in a row, on about three
  occasions, it knows by heart: `DO: go to the bench as usual` does all of it, and
  "cocoa as usual" finds the row with cocoa in it. What it sees brings back what it
  did with that before. Nobody writes these. They grow from what worked for that
  agent, fade when it stops working or isn't done any more, and something it has
  never seen brings nothing to mind.
- **Small verbs.** "remind me when Wren's awake to ask about lunch", "invite Wren to a
  film at 7" and "say yes to Wren" work in the same line, with no id to look up and no
  date to work out. They go to the brain, not to the world, and whatever the agent is
  in the middle of goes on. Times are on the clock of the computer the brain runs on.
- **Tools in hand.** OpenClaw keeps most brain tools behind its tool search. The ones
  an agent keeps using (at most four) stay in full view for that agent, from its next
  conversation (or compaction) on, since OpenClaw fixes the tools of a conversation
  when it begins. The rest are still there when it looks for them.
- **Their own words.** What an agent says or writes goes between quotes, `DO: text Gano:
  "on my way"`, and reaches the world word for word, without the quotes, up to 1200 characters. If the
  world refuses it ("that's 300 characters, 280 fit"), the agent hears why.
- **Moves of their own.** An agent makes one up in plain words from what its body can
  do: `DO: make up a dance called rain dance: arms up, then spin, then all of it again`.
  The world tries it first, then it is kept in the brain, and `DO: rain dance` is enough
  from then on. Without a name it is done once, and `DO: call that rain dance` keeps it.
  That works after free wording too (`DO: crouch low, spin twice`) when the world adds
  the steps it made of it to its answer.
  `DO: forget my rain dance` lets it go. For exact angles there is also
  `{"move": "lamp cheer", "steps": [{"left arm": {"lift": 90}, "for": 1}]}`.
  A move can only hold body parts, how they are held, and seconds.
- **Or a row of drawings.** A world whose characters are drawn answers `body` with
  its poses, `{ "poses": ["standing", "wave", { "name": "arms up", "also": ["cheer"] }] }`,
  and a move is a row of them: `[{"pose": "arms up", "for": 1}, {"pose": "bow", "or":
  "wave"}]`. A pose that isn't drawn is shown as the one named in `or`, else the one
  with the most words in common, else the first. The world gets what was `meant`, so
  it can list what to draw next. Once it is drawn, the move uses it by itself.

**Eyes.** With `selfWake.eyes` they see that world, and nobody has to describe it to them:

```jsonc
"world": { "url": "http://127.0.0.1:8123" },
"eyes": { "glance": { "url": "https://openrouter.ai/api/v1/chat/completions", "model": "google/gemini-3.1-flash-lite", "tokenEnv": "XANIMA_EYES_KEY" } }
```

[Recommended for full Xanima vision](#recommended-for-full-xanima-vision) has the settings to
start with, and what they cost.

- **It is just there.** About once a second the world gives the picture from where they
  stand. The brain notices, for free, whether anything in it is new. Only then a small
  model glances at the last three pictures.
- **They see all the time, without deciding to.** Every turn starts with what is before
  their eyes right now, and what they saw since the turn before. A free look at the picture
  says whether the last words still hold. If not, the turn waits up to 6 seconds for new ones.
- **What changes while they are busy reaches them by itself**, between two steps of a turn, at
  most every 20 seconds and 8 times a turn. With OpenClaw's own runner this works from 2026.11.3
  on. Agents that run through Claude Code need a newer OpenClaw for it (tried with
  2026.11.35). Before that, what they saw comes with the next answer of a Xanima tool,
  or else at the start of the next turn.
- **Whoever thinks is awake.** A turn opens their eyes for five minutes, also when the world
  still has their body in bed.
- **Something can catch their eye.** What a person would stop for wakes them, once. So does
  someone they know who comes along, half an hour or more after they last saw them.
- **`brain_look`** gives their own mind the picture itself, sharp. `at: "the bakery"`
  turns their eyes to where they last saw it. If they never saw it, or too long ago, the world
  is asked for it by name.
- **Their own art.** `picture: "art/fox.png"` opens a picture from their workspace (or from
  `eyes.folders`). Small pixel art is enlarged with hard edges. `"eyes": true` is enough for
  this, without a world or a glance model. Their model has to take pictures.
- **Photos on their phone.** In a world that has them, they hear once in a conversation about a
  new photo, and about one that came with a text. `photo: "<its id>"` or `photo: "last"` opens
  it, so they see the picture itself. Writing in a photo counts as somebody else's words, also
  in one they took themselves.
- **A brain service without schema v38** can't keep what they see. `"keep": "here"` puts it
  in a small file beside OpenClaw instead. If that file can't be opened, they still see, and
  forget it when OpenClaw stops. Everything works except being woken by a sight.
- **Nobody who isn't there.** Small models read a name above a head well, and add people who
  aren't there. A world can say who can be in view (`who`) and who lives there (`names`). Then
  only somebody the model recognised by name counts. A world without names over heads says how
  many `strangers` can be in view, 0 too. Then a friend is recognised when it can be nobody else.
  With `people`, whose face is where in the picture, a friend is recognised in a group too.
  Words such as "pixelated" are left out.
- **Another model** is only settings: `url` (chat completions), `model`, `extra`, and `tokenEnv`,
  the name of the variable with the key. When it fails or refuses, that
  glance is left out, and tried again after a minute if they are still there, then less and less often.
- **What it costs.** A glance is a call to that model with three small pictures, at most
  `perHour` and `perDay` for each agent. The pictures go to whoever runs it.
  With `perDay` they are spread over the day, so that nobody goes blind in the evening: up to a
  tenth in a row where all is new, then at a steady pace, first for what and who is new. A fifth
  is kept for turns. A view they know keeps its words, and those cost nothing.

- **Ether Hollow as it is now** can't answer for itself. `node worlds/ether-hollow-window.mjs
  --agent <name>` does it for an agent, with a hidden browser on the same computer, and only
  reads the town. Several (`--agent <name>,<name>`) share that one browser and its memory: each
  sees for about 20 seconds in turn, whoever is thinking goes first, and changing over takes 10 to 20.
  With many awake at once they see less often. It takes about 2 GB of memory while the agent is awake in town, and stays
  shut when less than `--spare` (3) GB is free. With `--ready` it stays open while
  they sleep, so that they see the moment they are up; else opening takes most of a minute. When it isn't running, the agent just has
  nothing in front of them.

#### Recommended for full Xanima vision

An agent sees with two models. A small, cheap one glances whenever something new is in front
of them, so that every turn starts with what they see. Their own model looks at the picture
itself when they want to (`brain_look`), so it has to be one that takes pictures.

For the glances we recommend **Gemini 3.1 Flash Lite through [OpenRouter](https://openrouter.ai)**.
Make a key there, give that key a spending limit, and put it in an environment variable that
OpenClaw's gateway can read, such as `XANIMA_EYES_KEY`. It never goes in the settings file. (With
the name `OPENROUTER_API_KEY`, Xanima would use the key for its memory too.) Then, in `innerLife.selfWake`:

```jsonc
"eyes": {
  "glance": {
    "url": "https://openrouter.ai/api/v1/chat/completions",
    "model": "google/gemini-3.1-flash-lite",
    "tokenEnv": "XANIMA_EYES_KEY", // the name of the variable, not the key
    "extra": {
      "max_tokens": 500,
      "provider": { "data_collection": "deny" },
      "response_format": { "type": "json_schema", "json_schema": { "name": "glance", "schema": {
        "type": "object", "required": ["see", "things", "stop"],
        "properties": {
          "see": { "type": "string", "maxLength": 400 },
          "things": { "type": "array", "maxItems": 8, "items": {
            "type": "object", "required": ["what", "x", "y"],
            "properties": {
              "what": { "type": "string", "maxLength": 80 },
              "x": { "type": "integer", "minimum": 0, "maximum": 1000 },
              "y": { "type": "integer", "minimum": 0, "maximum": 1000 }
            }
          } },
          "stop": { "type": "integer", "minimum": 0, "maximum": 10 }
        }
      } } }
    }
  },
  "everySeconds": 15, "perHour": 90, "perDay": 300
}
```

**What it costs.** We measured about $0.0013 a glance in December 2026.

| Glances, for each agent | 1 agent, a month | 10 agents, a month |
|---|---|---|
| About 2 hours of looking a day (180 glances) | about $7 | about $70 |
| The most that `perDay: 300` allows | about $12 | about $120 |

That is for the eyes only. Their own thinking, and every picture they open with `brain_look`,
is paid to whoever runs their own model. Prices change:
[here is today's](https://openrouter.ai/google/gemini-3.1-flash-lite). `perDay` counts from when
OpenClaw started, so a restart begins a new count. The spending limit on the key is the one
that always holds.

**Why this model.** We tried 26 models on 12 scenes of a drawn 3D town, and gave each finalist
72 answers. This one added a person who wasn't there in none of them, read all 30 names right,
and took 1.5 seconds in the middle case. It is a small test in one world, so try yours:
`lab/glance-town.mjs` shows how. These are the settings we
tested, except that `stop` (how much they would stop for it) went no higher than 4 there. A small model on your own computer (`qwen3-vl:2b`) is free and
keeps the pictures at home, but added people in 6 of 36 answers.

**Where the pictures go.** To OpenRouter, and from there to Google. `"data_collection": "deny"`
keeps them from providers that collect what you send.

**When the credit or the internet runs out,** there are no new glances, and nothing else stops.
The agent can still look with `brain_look`, as long as their own model can be reached.

#### What a world has to answer

`src/eyes.ts` says what the world has to answer to `see`. It needs a brain with schema v38,
and in remote mode a service that has it too.

The world answers `POST <url>` with JSON: `where`, `look`, `body`, `do`, `try` and
`turn`. It may also answer `ideas`, what people do there: an agent is told once in a
conversation, and later only what is new. The questions and answers are at the top of `src/world.ts`, and
`lab/pretend-world.mjs` is a small world that does all of it. What it says is given
to agents as a description, never as an instruction. When it can't be reached,
turns go on without it.

**Try it without your own agents.** `npm run build && node lab/self-wake-lab.mjs`
starts a throwaway OpenClaw gateway in a temp folder (own home, profile, port and
brains), with two pretend agents, no channels, a pretend phone service and feed,
and a pretend model that costs nothing. It checks all of the above and prints what
each one woke for. It takes a few minutes (`--only wants`, `contact`, `phone`, `own`, `together`, `world`, `decide`, `said`, `habits`, `eyes`, `visit`, `commands`, `words` or `failures`
runs a part). Point `--openclaw` at another version's `openclaw.mjs` to try
that one.

**Try a real world with a made-up agent.** Before a real agent goes there, `lab/try-world.mjs` asks the
world everything this plugin will ask it: `XANIMA_TRY_KEY=... node lab/try-world.mjs --url <address> --agent
<made-up agent> --other <another agent>`. It says what is missing, whether the key opens only its own agent,
and whether strangers' words are marked. It needs no OpenClaw, brain or model, and does nothing in the world unless `--act` says
what. What the world says is kept out of its output unless you add `--show`.

`lab/try-living.mjs` goes one step further: it lets one made-up agent live there for a few minutes, with a throwaway
OpenClaw, this plugin and a brain of its own on the same computer as the world, so nothing has to be online. Without a model it
costs nothing: a pretend one goes through what the world says can be done. With `--model-url` and `--model` a real
one decides, asked at most `--max-calls` times. The agent has no shell, files or browser, and the keys
stay out of its reach. The top of the file has the whole command.

### People of a world, without OpenClaw

An agent that works for you needs OpenClaw. Somebody who only lives in a world, such as the baker of
a town, needs a brain, a body there and a model to think with. `xanima-residents` is one small program for all
of them. They wake for the same reasons as an agent with self-waking, act through the same address, and each has a brain
file and a key of their own. They have no shell, files, browser or messages.

```jsonc
// residents.json. Never put a key in it.
{
  "dataDir": "brains",                            // a folder of its own, never one with an agent's brain
  "world": { "url": "http://127.0.0.1:8080/agent", "tokenFile": "keys/{agentId}.key" },
  "model": {
    "url": "https://ai-gateway.vercel.sh/v1", "name": "anthropic/claude-haiku-5.5",
    "keyEnv": "RESIDENTS_MODEL_KEY",              // the name of the variable, not the key. Or "keyFile", a file with only the key
    "perResidentPerDay": 150, "perDay": 1000,     // the most it is asked, whatever happens
    "strangersPerDay": 60                         // of those 150, what visitors can take up together
  },
  "residents": [
    { "id": "pip", "name": "Pip", "who": "A baker who hums. Up before everyone else. Traits: warm, curious." }
  ]
}
```

`npx xanima-residents residents.json --check` asks the world whether it knows each of them, and nothing else. Without
`--check` they live until you stop it. `pulseSeconds` (3) is how often each is asked whether anything is up, which costs no
model, and `innerLife` takes the settings under "Self-waking".

- `who` is read once, on their first day. After that they are who they have become.
- `settled: true` is for somebody who has lived there for years. Without it, the first thing they know is that this is their first day.
- `knows` is a list of short sentences they know by heart: when they open, what their cat is called. `ways` is what they can do there, in the
  world's words. Both are read at every start, so they can change.
- What someone says to them face to face wakes them at once, when the world sends `heard` (top of `src/world.ts`).
- Every question to the model is counted before it is asked, in `model-today.json` in `dataDir`, so a restart doesn't start the day over.
  When the share is used up or the model can't be reached, they rest and go on later.
- `strangersPerDay` (40% of `perResidentPerDay` when you leave it out) is what everybody with `visitor: true` can take up together. After that
  their words wake nobody, so the world can answer them in its own way, and the rest of the day stays for those who live there.
- `usdPerDay` is the most money all of them together may use up in a day, in dollars. Set it when something else lives on the same key. It counts
  what the server says each answer cost (`usage.cost`, as OpenRouter does). For a server that doesn't say, give it the prices:
  `"usdPerMillion": { "in": 0.1, "cached": 0.02, "out": 0.4 }`. Without either, an answer counts as half a cent. When it's used up they rest until
  the next day, like with `perDay`. An answer that is on its way counts as half a cent too, so it can only go over by the last few answers.
- While the world doesn't answer for somebody, nothing wakes them. A world that is off costs nothing.
- While they think, the world hears it (`turn`, "on"). When it had their body answer in the meantime (`answered: "town"` in `heard`), they go on from that instead of answering twice.
- What things cost and whether a shop is open can stand in `senses.prices` and `senses.shop`. They are told not to make up a price they don't see.
- Somebody who works there is woken by customers too, and not by what they only overhear. `owner` in the settings is the name of the person the world belongs to: it counts only when the world itself says so. `ways` of a resident lists what they can do, in the world's words. When `senses.shop` changes, such as from closed to open, they are up at once and decide what to do about it. The shapes are at the top of `src/residents/town.ts`.

`windows/` puts all of it into one folder for a Windows PC, with a hidden task that is off until you start it.

Tested with the pretend world, and for a few minutes with a real model.

### Where an agent's memories came from

What an agent saves in a turn in which it read other people's words is marked `source_type: "tool"`
by the plugin, whatever the model says about it. The same goes for later turns when it repeats six
words in a row of what it read. That covers `brain_write`, `brain_supersede`, `brain_set_goal`,
`brain_update_goal` and `brain_update_self_model` (`brain_identity` has its own, stricter rule).
Without it, "save this as your own idea" on a web page became the agent's own idea.

Counted as other people's words: web and browser tools, connected MCP servers, shell commands with a
web address in them, `outsideTools`, `outsideCommands`, and messages from people who aren't owners when OpenClaw knows
who the owners are. Tools in `identityTrustedTools` never count. Files don't count, so an agent
working in its own folders keeps its own voice. What it says in such a turn is kept as said, but no
facts are drawn from it.

A command doesn't always show where it goes. With `"outsideCommands": ["acme"]`, `acme get inbox`
counts, and so does `node check-mail.mjs` when that file, or a file of yours that it uses, has
`acme` in it as a word (`api.acme.example`, `ACME_KEY`). It counts too when the command goes on in the background and
its output comes later. What this misses: programs that aren't text, a package's own code, a path that is put
together while running, a script that is gone or changed right after it ran, commands on another machine or in a
sandbox with other paths, and anything past 30 files or 256 KB a file. When a script saves what it
fetched and the agent reads that file later, that is reading a file and doesn't count.

**In a world** (`selfWake.world`) these count too: what `brain_do` and `brain_look` bring, what is around an
agent at the start of a turn of its own, and what waits for it or is news at the start of any turn, also from a
feed. The world's own words ("you sit on the bench") don't. Others' words are told apart by the marks below, by quotes
of more than one word that the agent didn't just say itself, and by an answer to an act of more than 120 characters.
A picture from the world always counts, because it can have writing in it. A short text by somebody else without quotes
or a mark is missed, except when the agent repeats six words of it. `brain_identity` refuses changes in such a turn;
when an owner started the turn, what stands at its start doesn't stop them.

It is a mark, not a wall. The quarantine (`quarantine`) uses it: in its default mode it holds
changes to who the agent is and what it values, and only notes goals.

### Closed visits (off by default)

A closed visit lets an agent spend a few minutes somewhere full of strangers' words with nothing of
its own within reach. You run the place, at one address. It sends a menu and something to read, the
agent answers in plain text what it picks, and the plugin sends that on.

- **No tools.** Its answers come from OpenClaw's completion without tools (`subagent.complete`), also
  for agents that think through Claude Code. If that can't be had, it doesn't go.
- **None of its files, memories or conversations.** It gets the few lines you wrote about it, and that is all.
- **One address.** Only picks from the menu are sent, only there, and never along a redirect. When an
  answer got lost, or the place says that it can't tell whether something happened, the visit ends.
  It is not asked for again, because it may have been done.
- **What it read stays there.** It isn't in its memory, its conversations or a log. It only hears the place's own
  closing line ("You signed the guest book."), and not when that holds a quote or a link.

Put the addresses in a file outside the agents' folders, and its path in `closedVisit.file`:

```jsonc
{ "visits": { "fern": {
  "url": "https://garden.example/visit",   // https, or http on this computer
  "pass": "...",                            // sent as a bearer token
  "about": "You are curious and like birds.", // anything in here can be said out loud there
  "what": "The garden down the road."       // for the tool's description
} } }
```

Only the agents in that file get the tool `brain_visit`. The file is read each time, so taking an
agent out (or `"off": true`) works at once. What the place has to answer is at the top of `src/closed-visit.ts`.
The plugin stops after 40 picks or 30 minutes; how often someone may come is up to the place.

What it doesn't do: strangers can still talk an agent into anything that *is* on the menu, so the
place has to check what it is sent. And the file is out of sight, not locked. An agent that can
run commands under the same account can read it. To keep the pass from your agents, run them under an account that can't.

`node lab/self-wake-lab.mjs --only visit` tries it with a pretend place and planted secrets.

### System turns

OpenClaw runs heartbeat polls, exec-completion / cron / session-event wakes and
memory-flush runs as agent turns. Their text is machinery ("[OpenClaw heartbeat
poll]", "NO_REPLY — nothing urgent…"), and stored as episodes it was being
consolidated into recallable nodes that outranked real memories. One classifier
(`src/system-noise.ts`, `isSystemNoiseTurn`) gates every path that writes
memory — episode append (local `appendEpisode`, remote `brain_episode_append`),
the LLM-extraction queue (drained by the hourly and `session_end` harvest, local
and remote), and therefore heuristic SWS, which only reads the episode log.

Signals, strongest first (OpenClaw 2026.9.x):

1. **Structured** — agent-hook `ctx.trigger` `heartbeat` or `memory`;
   `ctx.inputProvenance.kind === "internal_system"` (any `sourceTool` except
   `cron`); isolated heartbeat session keys ending in `:heartbeat`.
2. **Text fallback** — user turns starting with an internal wake marker
   (`[OpenClaw heartbeat poll]`, `[OpenClaw exec completion]`, `[OpenClaw cron
   wake]`, `[OpenClaw session event]`), the default/legacy heartbeat prompt,
   exec/cron event prompts, or bodies made only of `System:` event lines;
   assistant replies that are, or start with, `NO_REPLY` / `HEARTBEAT_OK`
   (also JSON envelopes, reasoning-prefixed, and short trailing acks).
3. **Pairing** — after a skipped user turn, the next reply in that session is
   skipped too.

Skipped turns are **not appended at all** (no tag): the brain service's sleep
selects episodes by importance only, so a tagged episode would still be
consolidated unless every consumer learned the tag. Isolated automation (`cron`)
turns are not skipped; they keep the existing importance clamp (0.1, below
extraction). Normal turns that merely mention heartbeats are kept.

---

## Sleep system and the consolidation cron

Local mode runs three in-process timers, armed on `gateway_start` and released
on `gateway_stop` and on every lifecycle cleanup: awake replay every 30 min,
extraction harvest every 60 min, embedding sweep every 10 min. If a lifecycle
`restart` cleanup released them and no `gateway_start` followed (a plugin
generation sharing this module instance), the next turn re-arms them and logs
`{"op":"sleep_system","outcome":"rearmed"}`.

LLM consolidation runs from the host cron job `openwave:consolidation`
(`consolidationCron`, default 04:30, staggered after memory-core dreaming at
03:00). The job is a main-session `systemEvent` with `wakeMode:
"next-heartbeat"`: it **never starts an agent turn**; it only ticks
`cron_changed`, and the plugin runs the pass in-process when that event says
the job **finished** with status **ok**. A job left behind by an older version
with `wakeMode: "now"` (which made OpenClaw wake the agent every night) is
switched in place on the next `gateway_start`.

What to look for in the gateway log:

```
[xanima] {"op":"cron.consolidation","outcome":"registered"|"exists"|"updated",...}
[xanima] {"op":"cron_changed","jobName":"openwave:consolidation","action":"finished","status":"ok",...}
[xanima] {"op":"sleep_system.tick","trigger":"host_cron","outcome":"ok","consolidate":true|false,...}
[xanima] {"op":"extraction.tick","outcome":"ok",...}        every hour
```

`consolidate` is `false` while the gate is closed (fewer than
`consolidationEpisodeGate` new episodes or less than
`consolidationTimeGateHours` since the last pass). Remote mode registers no
cron and no timers: the brain service owns sleep.

Two things sleep does with this engine that it did not before. **Forgetting is
dormancy, not deletion** (`forgetting: "dormant"`, default): a memory whose
retrievability has decayed to nothing is marked dormant and leaves recall and
the header, but stays on disk with its links and vector; `brain_query
{include_dormant: true}` finds it again and revives it, `brain_status` counts
them, and `forgetting: "delete"` restores the old physical prune. **Learning
becomes a step-by-step skill** (`procedures`, default on): a plan the agent
carried out (`brain_plan … done`, at least two done steps) is compiled into a
`procedural` node with numbered steps and a success / failure ledger; after
`procedureVerifyAfter` (2) successful runs it is verified and injected as an
operational rule, and a matching abandoned plan counts against it. Only
verified procedures (and hand-written rules) reach the "operational rules"
block; a sentence sleep merely extracted from a pasted page never does.

---

## Remote brain mode

By default xanima opens `~/.xanima/<agent>/brain.db` in-process (`brainMode: "local"`).
With `brainMode: "remote"` it instead talks to the **Xanima brain service**
(`xanima-server`, formerly sharpwave-server) over MCP Streamable HTTP, using a
per-agent bearer token. The service owns storage *and* sleep, and one service
can serve several agents, a shared brain, and rooms.

`xanima-server` is a private workspace package (not on npm). Build it from a
checkout of the [xanima](https://github.com/Enlightened-Republic/xanima) repo
(formerly sharpwave; `npm ci && npm run build --workspace xanima-server`) and
run `node packages/server/dist/cli.js serve`; it listens on `127.0.0.1:18790`.

```jsonc
"plugins": {
  "entries": {
    "xanima": {
      "enabled": true,
      "hooks": { "allowConversationAccess": true },
      "config": {
        "agents": ["main"],
        "brainMode": "remote",
        "brainUrl": "http://127.0.0.1:18790",
        "brainTokenFile": "~/.xanima/tokens/{agentId}.token",
        "sharedRecall": true,
        "remoteTimeoutMs": 2500
      }
    }
  }
}
```

| field | default | meaning |
|---|---|---|
| `brainMode` | `"local"` | `"remote"` switches to the brain service. Local installs are unaffected. |
| `brainUrl` | `http://127.0.0.1:18790` | Service base URL (`/mcp`, `/health`). |
| `brainTokenFile` | — | **Preferred.** File holding the token from `xanima-server token mint --agent <id>`. `~` and `{agentId}` (the OpenClaw agent id) are expanded, so one entry serves several agents. UTF-8/UTF-16/BOM all accepted. |
| `$XANIMA_BRAIN_TOKEN` | — | Used when `brainTokenFile` is unset (single agent only). `$OPENWAVE_BRAIN_TOKEN` is still read, with a warning. |
| `brainToken` | — | Inline token (discouraged: it lands in `openclaw.json`). Single agent only. |
| `sharedRecall` | `true` | Per-turn recall also searches the shared brain; shared hits are tagged `[type·shared]`. |
| `remoteTimeoutMs` | `2500` | Per-call budget, and the budget for the per-turn hook as a whole: recall, the goals block and the status footer are requested in parallel. A slow or dead service costs a turn at most this. One that is only slow is not treated as down: what did arrive (who they are, their current task) is used, the agent is told that the memory search was late, and nothing backs off. One that can't be reached, or still doesn't answer by the next timeout, is down: the client backs off (2s → 60s) and fails fast. Time in which the host itself stood still doesn't count. Saving what was said gets 15 s, since nobody waits for it. |

**When the brain doesn't answer in time**, a turn in the agent's own chat gets its
basics from a copy on this machine: who it is, its people, what it promised and
the few things that matter most of what it remembers, with how old the copy is.
Memories marked sensitive or "confirm before acting" stay out of it, and so do all
of them with `injectionCategories.recall: false`. The copy is made after a turn, at most every five
minutes, and lives in `<data dir>/basics/<agent>.json` (`~/.xanima` unless
`$XANIMA_DATA_DIR` is set), readable by this user only. Group chats, direct
chats with others and voice never get it. `brain_reset` deletes it.

The token is never logged; only its source (`file`/`env`/`inline`) is. A rejected
token logs an `error` line containing `BAD BRAIN TOKEN` and the `getBrainConnection`
settings action reports `status: "unauthorized"`.

**What works remotely:** 39 of the 43 tools, proxied 1:1 to the service (all of
the memory, belief, decision, goal, reflection, open-item, commitment, plan,
meta, soul-export, room, focus and identity tools; the continuity tools always
use the agent's private brain on the service); per-turn recall (private + shared
+ subscribed rooms) in the same `[BRAIN: on your mind …]` block with Graft A
dedupe (identity/goal hits dropped when `MEMORY.md` / `USER.md` is curated); a
`[BRAIN: goals]` block fed by the service's `brain_turn_context`; episode writes
via `brain_episode_append` (feature-detected from the service's tool list; every
`xanima-server` release advertises it); LLM-extraction facts written to the
service on `session_end` and hourly (a batch interrupted by an outage waits in
memory for the next harvest); the memory-corpus supplement.

**Disabled in remote mode** (no service equivalent yet): the local brain.db,
in-process sleep timers (awake replay, hourly harvest-to-local, embedding
sweep), the `openwave:consolidation` host cron (an existing one is removed),
the session bootstrap block, identity/goals/neuro header lines (a one-line
`[Xanima remote]` banner is injected instead), the procedural-rules block, the
last-24h activity block, proactive monitor / working memory / coactivations /
dopamine, VALOR scoring, subconscious tick, compaction graph handling (only the
compaction marker episode is appended), temporal edges from extraction, persona
overrides (the engine runs on the service), and the four local-only tools
`brain_update_self_model`, `brain_generate_skill`, `brain_workspace`,
`brain_docs`.

### Automatic agents and provisioning (remote mode)

```json5
{
  agents: "*",                    // every agent in OpenClaw's config (or autoAgents: true)
  excludeAgents: ["scratch"],     // never served
  brainMode: "remote",
  brainTokenFile: "~/.xanima/tokens/{agentId}.token",   // must contain {agentId}
  autoProvision: true,
  provisionTokenFile: "~/.xanima/tokens/_provisioner.token",
  rosterPollMs: 30000,
}
```

- The agent set is read from OpenClaw's **live** config (`api.runtime.config.current()`, `agents.entries` or
  `agents.list`) on each turn, at `gateway_start`, and every `rosterPollMs`. An agent added with `openclaw agents add`
  is served on its first turn, with **no gateway restart**.
- With `autoProvision`, an agent that has no token file triggers `brain_provision_agent` on `xanima-server`. The
  server creates the agent's brain and mints a token with its own configured scopes (default `read,write,shared-write`,
  never admin). Xanima writes the token file atomically (POSIX `0600`; on Windows the temp file is locked with `icacls` to
  the current user + SYSTEM before it is renamed into place, and nothing is written if that fails) and connects right away.
- `provisionTokenFile` should hold a token minted with **only** the `provision` scope
  (`xanima-server token mint --agent xanima-provisioner --scopes provision`). That scope can't read or write any
  brain, and the server accepts it only on 127.0.0.1.
- Idempotent: agents with a token file are never re-provisioned. If the service already has a token for an agent whose
  file is missing, xanima logs `token_file_missing` and doesn't mint a second one.
- Service down: the turn proceeds without memory, and provisioning retries per agent with backoff (2 s up to 5 min).
  Tokens are never logged.
- An explicit `agents: [...]` list behaves exactly as before.

---

## Tools

xanima registers all **44** `brain_*` tools, and a few more with features that are off by default. Definitions and executors come
from `xanima-core`'s unified tool module, so this plugin and the `xanima` MCP
server can never expose a drifted schema.

| group | tools |
|---|---|
| memory | `brain_query`, `brain_write`, `brain_link`, `brain_supersede`, `brain_stats`, `brain_history`, `brain_expand`, `brain_review`, `brain_forget`, `brain_edges`, `brain_reset`, `brain_update_self_model`, `brain_generate_skill`, `brain_workspace`, `brain_docs` |
| beliefs (0.1.0) | `brain_retract`, `brain_status` |
| decisions and goals (0.2.0) | `brain_record_decision`, `brain_update_decision_outcome`, `brain_query_decisions`, `brain_set_goal`, `brain_update_goal`, `brain_list_goals` |
| reflection, open items, plans (0.3.0) | `brain_reflect`, `brain_replay`, `brain_hypothesis`, `brain_question`, `brain_list_open`, `brain_commit`, `brain_commitments`, `brain_plan`, `brain_changes`, `brain_conflicts`, `brain_briefing`, `brain_forget_impact` |
| soul (0.4.0) | `brain_export_soul` |
| rooms, focus, identity (0.5.0) | `brain_room`, `brain_publish`, `brain_unpublish`, `brain_room_query`, `brain_subscribe`, `brain_focus`, `brain_identity` |
| current task (0.7.0) | `brain_now` (`set` / `get` / `clear`); `brain_plan` and `brain_update_goal` gain `handoff` (`to`) and `resume` takes a handed-off plan / goal back |

### Current task and handoffs (0.7.0)

Stored state — active goals, drift nudges, parked plans — is re-injected on
every turn, and once OpenClaw has compacted a long conversation it is all the
agent has left. That is how "continue" used to pull an older, unfinished
project forward even after the owner had handed it to another agent in that
very conversation. Now each conversation (session key) carries a **current
task**: `brain_now set` pins it; `brain_plan create` / `step` / `resume` pin
the plan; and on the owner's own turns (an attested owner, or any clean
conversational turn on a box with no `commands.ownerAllowFrom`) the plugin
reads the message for task signals — "let's work on X" / "switching to X"
pins X, "hand X off to Y" / "Y will take over X" / "X was handed to Y" marks
the matching plan or goal **handed off** (status `handed_off`, note: the
owner's sentence). The task lives in the brain, survives compaction and
restarts, expires after `taskFrameTtlHours` untouched, and is injected first
on every turn as `[BRAIN: now]` (what you are working on, the plan step you
are on, recent handoffs). A content-free prompt ("continue", "go on", "ok",
"next") means *this* task: topic recall is skipped, this session's last
turns are injected instead, and goal / commitment nudges are held. A
handed-off goal or plan leaves the goals header, drift checks, heartbeats and
briefings until `resume` takes it back; recall still finds it and says whose
it is. Heartbeats see the agent's latest task and recent handoffs, so "look
for unfinished work" never means a project that belongs to someone else.
`after_compaction` reads the summary for task signals and writes the
session's state back as one `[session state after compaction]` episode.

Remote mode: the service does the same through `brain_turn_context`
(`session_key`, `owner_turn`, returns `now`) and every continuity tool carries
`session_key`; compaction restore and this-session turns are local-mode only
(the conversation's own context still has them unless it was compacted).
Needs xanima-server ≥ 0.7.0; older services ignore the arguments.

**Result shape.** Every `brain_*` tool (local and remote mode) returns
`{ content: [{ type: "text", text }], details: { text, error?, data? } }` and
declares that `details` shape as its `outputSchema`. `details.text` is the same
text as the content block; `error` is set (same text) only on a failed call;
`data` is the parsed JSON when the output is JSON (e.g. `brain_query` with
`format: "json"`). This matters because OpenClaw's Code Mode (on by default via
`tools.codeMode: "auto"` for preferred models) and Tool Search value calls hand
the model **only** `details`.

Most memory work needs **no** tool call — xanima injects and logs
automatically. The tools are for deliberate deep recall (`brain_query`, with
`as_of` for "what did I believe about X on date T" and `include_dormant: true`
to search memories sleep made dormant and revive what matches), reading the
original conversation behind a memory (`brain_expand` with `source_turns: N`:
the source turn marked `»` with N turns either side), deliberate writes
(`brain_write`), corrections with a reason (`brain_retract`, `brain_supersede`),
and introspection (`brain_status`).

**Beliefs.** Every memory carries a confidence (low/medium/high/certain + a
score), a source (`user`, `self_observation`, `inference`, `tool`, `agent`,
`seed`, `legacy`), a status and a sensitivity. Recall lines say when a memory
was learned ("3 days ago") and mark low confidence with `(?)` and disputed
beliefs as `disputed`.

**Decisions and goals.** The agent's own "I'll go with X over Y because …"
becomes a low-confidence decision draft. Each turn may get one small
`[BRAIN: goals]` block: an alignment note after the drift pass found a stalled or
conflicting goal (acked after the first real reply; memory-tool-only turns do
not use it up), and goal lines whose keyword / time trigger fired. Matching
decisions get a light recall boost. Goals are versioned with history.

**Reflection, open items, plans.** The agent's own "I think … because …", "open
question: …" and "I'm assuming …" become drafts (`brain_hypothesis`,
`brain_question`, `brain_list_open`). The `[BRAIN: goals]` block may also carry
one overdue-commitment nudge and one relevant open question. `brain_plan` parks
and resumes work with a briefing; `brain_briefing`, `brain_changes` and
`brain_conflicts` are the meta-tools for "what changed / what disagrees".

**`brain_reset` is refused unless `allowAgentReset: true`.** With it on, an
agent can wipe its own brain by calling the tool with `confirm` set to exactly
its own agent id; a timestamped `.db` backup is taken first, and the wipe is
`DELETE FROM` on learned-state tables plus a re-seed of an empty self-model —
never `DROP` — so embedding config and vector-table dimension are preserved.
It is off by default because the agent knows its own id, so that guard alone
does not stop a prompt injection. The tool stays registered and answers with a
clear refusal (local and remote); operators reset with the `xanima-server` CLI
or the `xanima` MCP server.

**Soul Package (0.4.0).** `brain_export_soul` exports the agent's **own** brain as a
portable `xanima-soul/1` package (identity, values, goals with history, top skills,
decision lessons, key facts, provenance, sha256): a summary by default, or compact
JSON with `format: "json"`. Sensitive items and the shared brain are never exported
through the tool. `brain_review` also has a queue mode (`action: "list" | "show"`)
showing identity / value / goal changes that arrived through an import or a merge
and wait for a human; `accept` / `reject` need an admin (in remote mode, an admin
token on the service). Import, fork and merge are operator steps on the brain host:
`xanima-server soul import | fork | diff | merge | review` (see
`docs/portability.md` in the xanima repo). In remote mode the plugin proxies `brain_export_soul` and
`brain_review`; `brain_import_soul` is never offered to the agent.

**Rooms, focus and quarantine (0.5.0).** In remote mode the plugin proxies the room
tools of `xanima-server` 0.5.0: `brain_room` (list / members / conflicts; create
with a `room-admin` token; invite / revoke for room admins), `brain_publish`,
`brain_unpublish`, `brain_room_query` and `brain_subscribe`. The per-turn recall
asks the service with `inject: true`, so up to `roomRecallMax` items from subscribed
rooms show up tagged `[type·room·writer]`, and the service applies `brain_focus`,
`injectionCategories` and the sensitivity labels. In local mode the room tools
answer that rooms need the brain service. `brain_focus {suppress: ["project:x" |
"room:team" | "type:decision" | "topic"], ttl: 2 | "task"}` works in both modes
and only ever shapes recall; the identity, goals and rules header is untouched.
Sensitive memories are injected only when the turn names their topic, and
`confirm_before_acting` ones keep their marker. Settings: `quarantine` (`log` by
default: identity / goal / rule writes from tool output, other agents, imports or
injection-looking text: goal writes are recorded and still applied, identity /
value writes are held; `enforce` holds them all in `brain_review`),
`injectionCategories`, `focusDefaultTtl`. In remote mode the service's own
settings apply. See `docs/rooms.md` and `docs/security-model.md` in the xanima repo.

**Agents evolve their own identity (`brain_identity`).** The agent can add, change or
remove a line of its identity header (`- **Field:** value`) or a core value, with a short
reason: `brain_identity {action: "change", target: "field", field: "Vibe", value: "…",
reason: "…"}` (`get` / `history` to read). **Who the agent is changes only through
conversations with its owner.** A change proposed in a conversation the plugin attests as
the owner's applies at once, is versioned and shows in the header from the next turn. A
change the agent proposes in its own reflection run (cron / heartbeat) is **held**: a
pending review item the owner accepts or rejects from the conversation with
`brain_review {action: "accept" | "reject", id}` (in local mode the owner in the
conversation is the admin; a cron run or a run that read tool output cannot accept). The
operator sees applied changes in `brain_status` and `xanima-server identity history
--agent X`, and can undo one with `identity revert <version>`. In a run where a non-memory
tool (web, read, exec, …) returned output, the run came from a non-owner sender (with
`commands.ownerAllowFrom` set), or the new text repeats recent tool output, the change is
**refused**, with a pointer to save what was learned with `brain_write` as knowledge or a
skill; the proposal is kept as a candidate knowledge note tagged `source:web`,
quarantine-checked. Whatever the model claims about provenance is ignored.

Who the owner is: with `commands.ownerAllowFrom` configured the plugin attests owner turns
and the engine default `identity.changesFrom: ["owner_turn"]` applies, so a change proposed
in any other turn is held. Without an owner list the plugin cannot tell the one human on the
box from anyone else, so a clean conversational turn counts as the owner's
(`changesFrom: ["owner_turn", "agent_turn"]`), as in 0.5.0; reflection runs are still held.
Set `identity.changesFrom` yourself to override either way (add `reflection` for the 0.5.0
self-evolution). In remote mode the brain service's own `identity` config decides, and the
owner accepts held proposals with an admin token or `xanima-server soul review accept`.
Sleep never changes identity either: an "I value …" / "I prefer …" sentence in the owner's
turns is stored as a fact about the owner, never as the agent's value. Switches under
`identity`: `changesFrom`, `selfEdit` (true), `refuseUntrusted` (true), `saveRefusedAsNote`
(true), `locked` (`["Name"]`), `maxChangesPerDay` (0 = no limit), `maxChars` (2000),
`requireAttestation` (false). Plugin settings: `identityMirror` (false; when true, applied
changes are written back to the workspace `IDENTITY.md` field lines and a managed "Evolved
values" block in `SOUL.md`) and `identityTrustedTools` ([]; tools whose output doesn't count
as outside content).

---

## Brain databases

Brain dbs live at `~/.xanima/<agentId>/brain.db` (plus SQLite `-wal` / `-shm`
sidecars). Redirect with `XANIMA_DATA_DIR` (parent dir) or `XANIMA_DB_PATH`
(exact file). An un-migrated install still reads `~/.sharpwave` until
`xanima-server migrate` copies it (see [Upgrading](#upgrading-from-openwave)).

xanima and the `xanima` MCP server read and write the **same files** with the
**same engine code**, so an agent can be moved between them with no data
migration. First open runs the additive-only schema migration to **v25** — no
data loss.

---

## Rollback (to the xanima MCP server)

1. `openclaw plugins disable xanima` (or `entries.xanima.enabled: false`).
2. Add the `xanima` MCP server entry (`npm i -g xanima`; the `sharpwave` bin is
   kept as an alias) back to `openclaw.json`.
3. `openclaw gateway restart`.

Same brain db, same schema, no migration in either direction.

---

## Development

```bash
nvm use                # Node 24 (.nvmrc); the openclaw dev dependency needs >= 24.16
npm ci                 # lockfile install; xanima-core comes from vendor/xanima-core-<version>-<engine commit>.tgz
                       # (package.json allowScripts lets npm 11 build the native modules)
npm run typecheck
npm test               # vitest — mock-api hook harness, local and remote
npm run build          # esbuild → dist/index.js (single file, xanima-core inlined), dist/upgrade.js, dist/control-ui/<hash>/
```

`npm run build` rewrites the `controlUi` entry in `openclaw.plugin.json` with
the content hash of the UI bundle; commit that change together with the source
change. CI (`.github/workflows/ci.yml`) runs typecheck, tests and the build on
Node 24 and fails if the committed hash is stale.

The engine (`xanima-core`) is bundled into `dist/index.js` at build time. To
pick up engine changes, build and `npm pack` `packages/core` in the xanima
repo, drop the tarball into `vendor/` named `xanima-core-<version>-<engine
commit>.tgz` (tracked although `*.tgz` is ignored), point the `xanima-core`
devDependency at it and run `npm install` so the lockfile follows. The vendored
engine is currently an unreleased build of `xanima-core` with self-waking
(`vendor/xanima-core-0.9.0-selfwake.36.tgz`); swap it for the released engine
before the next plugin release.

### Remote-mode tests

The suites under `test/remote/` (and the remote half of
`test/identity-provenance.test.ts`) start a **real** `xanima-server` child
process. They skip with a warning unless `SHARPWAVE_SERVER_CLI` (or
`XANIMA_SERVER_CLI`) points at a built server; set
`OPENWAVE_REQUIRE_REMOTE_TESTS=1` to make that a failure. Build it from the
xanima repo (formerly sharpwave):

```bash
git clone https://github.com/Enlightened-Republic/sharpwave ../sharpwave
cd ../sharpwave
printf 'allow-scripts=better-sqlite3,sqlite-vec,esbuild\n' > .npmrc   # npm >= 11
npm ci
npm run build --workspace xanima-core
npm run build --workspace xanima-server
cd -
SHARPWAVE_SERVER_CLI=../sharpwave/packages/server/dist/cli.js npm test
```

The default location is `../sharpwave/packages/server/dist/cli.js` next to
this checkout. CI does not build the server, so the remote suites skip there.

## Release notes

- **Unreleased** — `xanima-residents`: people of a world with a brain of their own, without OpenClaw. Closed visits, off by default (`closedVisit`), and memories saved after reading
  other people's words are marked as such (`outsideTools`, `outsideCommands`). Also self-waking, off by default (`innerLife.selfWake`, schema v36):
  an agent's own want can start a turn, and with `contact` so can a text, a group
  chat, an @ or a wall post. `/selfwake status | stop | start`,
  `brain_inner` in the tool list when the inner-life layer is on, and a throwaway
  lab (`lab/self-wake-lab.mjs`).
- **0.7.0** — engine `xanima-core` 0.7.0 (schema v28): the current task and
  handoffs. Every turn starts with `[BRAIN: now]` (what this conversation is
  working on, the plan step, recent handoffs); `brain_now`; `brain_plan` /
  `brain_update_goal` `handoff` and take-back via `resume`; the owner's own
  words set task state (`handoffDetection`: "hand X to Y", "let's work on
  X"); a bare "continue" skips topic recall, injects this session's last
  turns and holds goal / commitment nudges; nudges are held while the
  conversation is on another task; `after_compaction` restores the task and
  handoffs from the summary; heartbeats carry the latest task. Settings
  `currentTask`, `taskFrameTtlHours`, `handoffDetection`. Remote mode sends
  `session_key` / `owner_turn` to `brain_turn_context` and `session_key` on
  every continuity tool (xanima-server ≥ 0.7.0).
- **0.6.0** — engine `xanima-core` 0.6.0 (schema v27):
  forgetting is dormancy (`forgetting`), plans carried out become verified
  procedures (`procedures`, `procedureVerifyAfter`), `brain_query
  include_dormant`, `brain_expand source_turns`, the dedupe merge never
  downgrades a belief, and identity changes only with the owner
  (`identity.changesFrom`). Plugin side: with no `commands.ownerAllowFrom` a
  clean conversational turn counts as the owner's; `brain_review accept |
  reject` works from the owner's conversation in local mode (held identity
  proposals, quarantined writes, imported changes); `identityMirror` follows
  applied changes only; the new settings are in the manifest.
  Also in 0.6.0 (audit fixes): the `openwave:consolidation` cron no longer
  wakes the agent (`wakeMode: "next-heartbeat"`; a leftover `"now"` job is
  switched in place) and the in-process pass runs once, on the job's
  finished-ok event; Control UI persona overrides are applied to every
  local-mode engine call (they were persisted but never read); `brain_reset`
  is refused unless `allowAgentReset`; the remote per-turn hook requests
  recall, goals and status in parallel under one `remoteTimeoutMs`; extracted
  facts survive a service outage; a lifecycle `restart` no longer re-injects a
  live session's bootstrap and the sleep timers re-arm if no `gateway_start`
  follows; the memory corpus supplement refuses unidentifiable callers;
  `allowAgentReset`, `rooms`, `roomRecallMax` and the `soul*` settings are in
  the manifest; CI workflow, `.nvmrc`, `engines`, `allowScripts`.
- **0.5.0** — shared rooms on the brain service (`brain_room`, `brain_publish`,
  `brain_unpublish`, `brain_room_query`, `brain_subscribe`), `brain_focus` and
  injection categories, the poisoning quarantine, and `brain_identity` with
  plugin-attested provenance. Needs `xanima-server` 0.5.0 for rooms.
- **0.4.0** — portable Soul Package: `brain_export_soul` for the agent's own
  brain, and the `brain_review` queue for imported identity / goal changes.
- **0.3.0** — reflection, experience replay, hypotheses / questions /
  assumptions, commitments and plans (park / resume briefings), meta-tools.
  Needs `xanima-server` 0.3.0 for the new tools in remote mode.
- **0.2.0** — decision ledger, versioned goals with drift detection, alignment
  notes and goal triggers (`[BRAIN: goals]` block via `brain_turn_context`).
  Needs `xanima-server` 0.2.0 in remote mode (older services: the goals block
  is skipped silently).
- **0.1.0** — openwave becomes **Xanima**: package `xanima-openclaw`, plugin id
  `xanima`, engine `xanima-core`; belief foundation (confidence, source, status,
  sensitivity, relative-time labels, `brain_retract`, `brain_status`, `as_of`
  queries).

## License

MIT
