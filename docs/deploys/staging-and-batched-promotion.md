# Proposal: deploy `main` to staging continuously, promote production in batches

Status: **proposal only. Nothing here is built, and the deploy pipeline is unchanged.**
Written 2026-12-12 for work order §1.6.

## Why

Production deployed about 50 times between Dec 8 and Dec 12. Every deploy is a moment when open
tabs and suspended apps are running a build the server no longer serves. That caused the
"reopen the app → error panel" crash (§1 of the work order). The §1 fixes make that crash
recoverable: old chunks stay servable for 7 days, the app reloads on resume, and chunk errors reload
or show a banner. Fewer production deploys would make it rare as well. Fewer deploys also mean
fewer container swaps killing in-flight requests (see `worker-release.yml`'s header), less build
spend, and a place to catch a bad merge before users see it.

## What it would look like

| | Today | Proposed |
|---|---|---|
| A merge to `main` | builds production (`railway-deploy.yml`, batched, ~18–35 min) | builds **staging** only |
| Production | every merge | a `production-release` branch, fast-forwarded on a schedule |
| Production deploys/day | ~50 | ≤ 3, plus manual hot-fixes |
| Migrations | applied by `allfantasy-v2-main`'s preDeployCommand **on merge** | applied to the staging Neon branch on merge; to production at promotion |

1. **A Railway `staging` environment** in the AllFantasy project: `allfantasy-v2-main` and
   `allfantasy-v2-worker` duplicated, pointing at a **Neon branch** of production (scales to zero
   when idle, per §2f.6). Its own domain (e.g. `staging.allfantasy.ai`), `ALLOW_E2E_SEED=1`, no real
   email/SMS/Meta CAPI keys (see the agent-tester section of `CLAUDE.md` for why).
2. **`railway-deploy.yml` targets staging**: the same batching logic, aimed at the staging
   environment instead of production.
3. **A smoke gate on staging** after each staging deploy: `npm run test:agent:readonly` against
   staging plus the Playwright mobile smoke. Each run records the sha it passed on.
4. **`production-release.yml`** (modelled on `worker-release.yml`): at fixed slots (proposal:
   10:00, 15:00 and 02:00 ET) it fast-forwards `production-release` to the newest sha that passed
   the staging gate, never forcing. `allfantasy-v2-main` production then tracks
   `production-release` instead of `main`.
5. **No promotion during NFL game windows**: Thu 20:00–24:00 ET, Sun 13:00–24:00 ET,
   Mon 20:00–24:00 ET, plus any window the §2b season clock marks "games live". A
   `workflow_dispatch` with `force: true` covers urgent fixes.

## What it costs

- One extra Railway environment. Staging web can sleep between deploys; its worker can run at
  1 replica with crons off except the ones under test.
- Builds: every merge still builds once (staging), and production builds ≤ 3×/day. Railway cannot
  promote an image between environments, so production rebuilds from the branch. That is about
  the same build count as today, with far fewer production swaps.
- Latency: a fix reaches users at the next slot (≤ ~12 h) unless promoted by hand.

## Decisions needed from the founder

1. OK to create the staging environment and the Neon branch (both cost money)?
2. The promotion slots and the game-window rule above.
3. Who may force-promote, and whether a force-promote needs the staging gate green.
4. Moving production `allfantasy-v2-main` from `main` to `production-release`: this is the
   actual pipeline change, and it switches the meaning of "merged" from "live" to "staged".
