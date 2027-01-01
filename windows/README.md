# `xanima-residents` on a Windows PC

A small program of its own: about 100 MB of memory and nearly no processor. It needs Node 24 (x64), no administrator, and nothing else restarts. Tried on Linux with stand-ins for `schtasks` and `vercel`; Windows itself is untried.

## Put it together
In the repository: `npm ci`, `npm run build`, then `node windows/assemble.mjs <folder>`. It compiles nothing, checks the two native parts and prints checksums. Then add `settings.json.gz` beside `manage.mjs`: the settings from the main README, gzipped, with `dataDir: "brains"` and `model.keyFile: "keys/model.key"`. If the folder has a `keys` folder already, leave it as it is.

## Install: nothing runs, nothing costs anything
From that folder:
1. `node manage.mjs install` makes the hidden task "Xanima Residents", switched off.
2. `node manage.mjs key <team>` makes an AI Gateway key called `xanima-residents` in that Vercel team, at most $2 a month, straight into its file. It stops when this sign-in doesn't show that team.
3. `node manage.mjs check`: the first three lines have to say OK. "The world answers" says NOT while the world is off.

## Go
`node manage.mjs check` with four times OK, then `node manage.mjs start`, and a minute later `node manage.mjs status`. `run.log` has lines with `op=residents.model outcome=ok`. It comes back by itself after a sign-in, and within five minutes after a crash.

## Way back
`node manage.mjs stop` lets it finish, stops it and keeps it off, also after a sign-in. `node manage.mjs remove` takes the task away too. The folder stays, with what everyone remembers. Delete the key in Vercel afterwards.

Every program of the same Windows account can read this folder. The log names nobody and no place (a refusal has one plain word for why, such as `why=too_far`), and the settings are packed so a text search doesn't find them, but that hides nothing from someone who looks.

## Something that never happened

What was said in a test stays in their memory like everything else. `node app/memory.mjs look <id> <from> <to>` copies the brain into `copies` and lists what was kept between two times. After `node manage.mjs stop`, `node app/memory.mjs out <id> <copy> <table:row> ...` takes out the rows you name and nothing else. The copy is the way back.
