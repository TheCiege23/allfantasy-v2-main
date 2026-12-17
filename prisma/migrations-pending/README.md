# `migrations-pending/` — written, reviewed by nobody, NOT in the deploy path

A migration in `prisma/migrations/` is **live**, whether or not it is committed:
`prisma migrate deploy` reads the **directory**, not git. Anyone running it from
this shared checkout applies every pending migration they find, regardless of
which one they meant to apply.

That is not hypothetical. On 2026-08-31 the commit/review session had already
handed its user `ALLOW_PROD_MIGRATION=1 npm run db:migrate:deploy:prod` to apply
*someone else's* Fantrax column, and had to retract it because an unrelated
324-line migration touching `leagues` was sitting in the same directory.

So: a migration lands here first, and moves to `prisma/migrations/` only when
its author's user has explicitly authorised applying it. Moving it is the
deliberate act; writing it is not.

## Why this is not just "commit it and be careful"

Committing makes a migration reviewable, which is good and should also happen.
It does **not** remove it from the deploy path — a committed migration in
`prisma/migrations/` is swept up by exactly the same command. Review and
reachability are different problems, and only this directory fixes the second.

## The cost of leaving one in the real directory

A migration that fails — including one that fails **correctly**, on a guard —
writes a `finished_at IS NULL` row into `_prisma_migrations`, and every later
`migrate deploy` then aborts with **P3009** until someone resolves it by hand.
A well-guarded refusal still blocks everyone. Parking it here means the guard
never has to fire.

## 2026-10-03: four moved to `prisma/migrations/` — and why the other seventeen stay

Moved, because each is **applied and recorded** in production with a `_prisma_migrations`
checksum equal to the sha256 of its committed LF `migration.sql`, **and** `schema.prisma` already
models everything it creates — so `migrate deploy` matches and skips it, and `migrate dev` gains
nothing to undo:

| moved | ledger checksum = LF file |
|---|---|
| `20260902000000_draft_fact_metadata` | `db0fe2033d…` |
| `20260902020000_yahoo_connection_identity` | `4b82763bc5…` |
| `20260904040000_deleted_league_tombstones` | `87cacb1cf8…` |
| `20260912020000_import_run_attempt` | `babd02fa75…` |

**Measured, not argued.** The full history was replayed into an empty throwaway Postgres 18
(`prisma migrate diff --from-migrations … --to-schema-datamodel …`) before and after the move.
With these four in, the replay still succeeds and the history-vs-schema diff **loses 60 lines and
gains 0** — the lines it loses are exactly these four migrations' objects. Positive control: a
planted migration creating an unmodelled table appeared in the same diff as `DROP TABLE`.

🛑 **The seven Commissioner OS migrations (`t101` … `t201`) are applied and checksum-match, but
CANNOT move.** Replayed on an empty database, `t101` aborts — `database roles not provisioned
(missing: commish_app, commish_migrate, commish_platform, commish_purge). Land T-001 first` — and
the other six depend on it. The roles are provisioned outside the migration history, so in
`prisma/migrations/` they would make every `prisma migrate dev` fail with P3006 and break any
database built from history. Parking is load-bearing for them, not housekeeping.

✅ `20260830190000_devy_head_coach_context` was applied with a CRLF ledger checksum (`ed157f6d5e…`)
that did not match its file (`f06fd2fa23…`). On 2026-10-03 the ledger row was corrected to the LF
digest and the folder moved to `prisma/migrations/`, after the same shadow replay as the four above:
the replay still succeeds and the history-vs-schema diff lost exactly its six `DevyPlayer` columns
and gained nothing (control: a planted column appeared as `DROP COLUMN`). See its `PROVENANCE.md`.
The other nine have **no** ledger row, so moving any of them would make
the next `migrate deploy` RUN it: `t101b` (do not apply yet), `fact_table_uniqueness` (deletes
duplicate rows), `league_max_pf_freeze`, the three `manager_psych_*` and `league_last_viewed_at`.

✅ **Two of the original nine are now RECORDED (2026-10-03, on the owner's instruction):**
`domain_os_facts` (16:08:55Z) and `weekly_matchup_roster_id_text` (16:09:03Z). Both had been
applied by hand and never recorded. Production was first verified to match each file exactly —
`domain_os_facts`' 10 column types, lengths, nullability and defaults plus its pkey and three
indexes; `WeeklyMatchup.rosterId` = `text` over 106,704 rows, 0 null, 0 non-numeric, four indexes —
with a positive control (planted wrong expectations were all reported). Then
`prisma migrate resolve --applied` from an LF export, so each ledger checksum equals the sha256 of
the committed LF file (`91be26727c…`, `91305477aa…`). A later `migrate deploy` now matches and
SKIPS them instead of re-running them. Both were then moved to `prisma/migrations/` the same day
(#1954 — see the section at the end of this file); a shadow replay of `main` afterwards showed the
move gave `prisma migrate dev` nothing to DROP, as it did for the four above.

## ✅ ALL SEVEN ARE APPLIED TO PRODUCTION (2026-08-31)

Of the seven, `t101b` below is still parked. The three added 2026-09-02 are in
three DIFFERENT states, and an earlier version of this paragraph lumped two of
them together as "verified against production 2026-09-04 as never applied
anywhere" — which was wrong about one of them. Re-measured 2026-09-04:

| added 2026-09-02 | on production | `_prisma_migrations` row | `migration.sql` on `main` |
|---|---|---|---|
| `draft_fact_metadata` | ✅ column live | ✅ recorded 2026-09-05 01:41:00Z | ✅ (`644ef25c0`) |
| `fact_table_uniqueness` | ❌ nothing applied | ❌ absent | ✅ (`644ef25c0`) |
| `yahoo_connection_identity` | ✅ all six statements | ✅ recorded 2026-09-04 16:22:59Z | ✅ |

✅ **The first row used to be the alarming one and is now closed.** For about three
days a schema change was live in production whose SQL existed only on
`commish-os/phase-0-1b` (`d65c84c7a`, never merged), so auditing the schema from
`main` could not explain where `dw_draft_facts.metadata` came from. Both halves are
fixed: the files were recovered onto `main` in `644ef25c0`, and the migration was
recorded in `_prisma_migrations` on 2026-09-05. Kept here rather than deleted
because the failure mode is reusable — a migration can be applied out of band and
leave no trace in the mainline history, and nothing in the tooling notices.

`yahoo_connection_identity` is recorded by hand with the real `sha256` of its
`migration.sql` (`4b82763b…`), so a later `migrate deploy` matches and skips.
It stayed here while `schema.prisma` lagged production (the note on that migration
below); the schema has since caught up, and it moved to `prisma/migrations/` on
2026-10-03 — see the section above. Everything else in this directory has been
applied and recorded in `_prisma_migrations` with the real `sha256` of its
`migration.sql`, so a later `migrate deploy` matches and skips rather than
re-running:

| migration | |
|---|---|
| `…_t101` | tenancy tables, League.tenantId backfill |
| `…_t007_audit` | AuditEvent + append-only trigger |
| `…_t008_constraints` | PlatformGrant partial unique |
| `…_t102_rls` | RLS policies + `app.*` bootstrap functions |
| `…_t106_suspension` | `app.tenant_is_writable` + policy tightening |
| `…_t112_key_role` | TenantApiKey.role (**needed a fix — see below**) |
| `…_t201_binding` | LeagueBinding, SyncJob |

Verified on production by effect: 7 recorded, **no P3009 landmine**, 9 tables with
RLS, 27 policies, the audit trigger present, 5 `app.*` functions, and `leagues`
still readable at 116 rows.

⚠ **`finished_at IS NULL` ALONE IS NOT THE P3009 PREDICATE, and this paragraph
used to say it was.** Production carries **5** rows with `finished_at IS NULL`
(failures from May and 30 August) and has done throughout — but every one also has
`rolled_back_at` SET, which is how a failed migration is marked resolved. P3009
fires on `finished_at IS NULL **AND** rolled_back_at IS NULL`, and that count is
**0**. Anyone re-running this check with the shorter predicate gets 5 and reports a
landmine that is not there; that mistake was made on 2026-09-04 and caught only by
reading the rows instead of counting them.

**T-001's second half is also done.** All 688 public tables are now owned by
`commish_migrate`; `commish_app` owns 0. `neondb_owner` — the role the running app
connects as — keeps SELECT/INSERT/UPDATE/DELETE because it is a member of
`commish_migrate` and inherits. That inheritance is what made the transfer safe;
it is also a trap, see below.

⚠ **The four roles are still `NOLOGIN`.** Nothing can connect as `commish_app`
yet, so the eleven `.spec.ts` suites still cannot run and no request path can be
routed through `withTenant` in a way that actually isolates.

🛑 **AND "ROUTE SOMETHING THROUGH `withTenant`" IS NOT A CODE TASK UNTIL THAT
CHANGES.** Measured on a branch: `neondb_owner` with `app.tenant_id` set to a
tenant owning 1 row saw **5** — every row in the table. It inherits
`commish_migrate`, matches the `maintenance` policy (`USING (true)`), and RLS
hands it everything. So a request path wired through `withTenant` on the current
connection sets the GUC, reads correctly, passes any test asserting `withTenant`
was called, and isolates nothing. That is the failure `TENANCY.md` §3.1 names,
reached from an angle the document does not: not "app and migrations share a
role", but "the app's role is a MEMBER of the migration role".

## ⚠ A THIRD CASE: applied to production, but NOT through Prisma

### `20260901220000_domain_os_facts` — ✅ moved to `prisma/migrations/` 2026-10-03 (see the end of this file)

✅ **RECORDED 2026-10-03 16:08:55Z** — see the 2026-10-03 section at the top. The table below
describes the state before that: the "RUNS it" row no longer applies.

**Applied to production 2026-09-01 by the owner, as raw SQL in a console.** So it
is neither "pending approval" nor recorded in `_prisma_migrations` — it is a
**backfill of the migration history** for a table that already exists.

The distinction matters on the next `migrate deploy`:

| | seven Commissioner OS migrations | this one |
|---|---|---|
| applied via | `prisma migrate` | raw SQL |
| `_prisma_migrations` row | ✅ present, real sha256 | ❌ **absent** |
| next `migrate deploy` | matches and **skips** | **RUNS it** |

That is safe only because every statement in it is `IF NOT EXISTS`: the run is a
no-op that succeeds and finally writes the missing `_prisma_migrations` row.
**Self-healing by construction — and it is the guards, not luck, that make it so.**
Without them the first `migrate deploy` against production fails, writes a
`finished_at IS NULL` row, and every later migration aborts with P3009 until
someone resolves it by hand — the exact failure this directory exists to prevent.

🛑 **Why it was ever needed.** `model DomainOsFacts` went into `schema.prisma`
with `f539b4016` (#580) and no migration. Reads degraded correctly to live
derivation, so nothing looked broken — but **writes threw P2021, were swallowed
twice, and `/api/cron/domain-os-refresh` reported `written: N` every 30 minutes
for rows it never wrote.** The Prisma *delegate* exists whenever the model is in
the schema, so the `if (!delegate)` guard never fired. Fixed on the code side in
the same change that staged this file (`OsStore.write` now returns `boolean`;
`refresh` reports `'write_failed'`), and that fix is **required independently** —
creating the table fixes today, not the next drift.

### `20260902000000_draft_fact_metadata`

✅ **APPLIED AND NOW RECORDED. `dw_draft_facts.metadata JSONB` is live on
production, and as of 2026-09-05 01:41:00Z it finally has a `_prisma_migrations`
row.** The next `migrate deploy` matches the checksum and SKIPS, rather than
re-running the file.

    checksum  db0fe2033dec05393e3cfb3622785946cdaf31a23f86c5befbd616e8cbfafbf9

That is the SHA-256 of the **LF** bytes of this directory's `migration.sql` (git
blob `9ea16c4a…`, 3288 bytes, 0 CR bytes). 🛑 **Editing `migration.sql` now breaks
the match** and Prisma will report a modified applied migration — the same caveat
`_t101` carries.

⚠ **Hash the LF bytes, not the working copy.** Prisma's checksum is the plain
SHA-256 of the file as the Linux build checks it out. Verified against two rows
Prisma itself wrote — `devy_passing_profile` (`242a721e…`) and
`recent_player_searches` (`22c730a7…`) both match their LF blob exactly, while the
same files hashed from a Windows CRLF working copy give `0be1601d…` and
`8791f5f1…`, which match nothing. A checksum taken from the working copy guarantees
the failure it is meant to prevent.

🛑 **HOW IT GOT HERE, KEPT BECAUSE THE FAILURE MODE IS REUSABLE.** For three days
the column was live in production while `d65c84c7a` — the only commit that had ever
contained this `migration.sql` — sat unmerged on `commish-os/phase-0-1b`. The
directory did not exist in a fresh clone. A migration parked here is meant to be
reviewable-but-unreachable; this one became **unreviewable-and-applied**, and
nothing in the tooling noticed. `main` recovered the files in `644ef25c0`.

⚠ **And note which check found it and which one lied.** `merge-base --is-ancestor`
answered "not on main" about BOTH the original branch commit (true) and, later,
about the recovered commits after the pusher cherry-picked them (false — a
cherry-pick renames the commit). Only `git patch-id --stable` distinguished the
two cases.

Evidence that the column was applied at all, since the line this replaces claimed
the opposite and claimed to have verified it:

- `pg_attribute` on production puts `metadata jsonb` at **ordinal 10**, immediately
  after `createdAt` at 9. The `20260407024117_init` `CREATE TABLE` ends at
  `createdAt`, so this column was appended by an `ALTER`, not created with the table.
- The only `ALTER` in the repo that adds it is this file.
- Absent on the test branch (`ep-muddy-leaf`), present on production
  (`ep-curly-block`) — the same query in the same run, so the lookup discriminates.
- 132,325 rows at the time of that probe, **0 with `metadata` populated**. (The row
  count moves — ordinary draft ingestion — so it is the ZERO that carries the
  meaning here, not the total.)

⚠ **ONE CONSEQUENCE REMAINS, AND IT IS THE ONE STILL OPEN.** `schema.prisma`'s
`model DraftFact` does not declare `metadata`, so this file's own stated order —
apply, then update `schema.prisma`, then ship writers — is stopped at step one.
Harmless today: 132,963 rows and **0 with `metadata` populated**, because the
writer change has not shipped.

> The other consequence used to read "a future `migrate deploy` **RUNS** this file
> rather than skipping it — safe, because `ADD COLUMN IF NOT EXISTS` makes the run
> a self-healing no-op." That was true until the row was written on 2026-09-05.
> It now matches on checksum and skips, which is why the row was written: relying
> on self-healing works until someone edits the file, and then the checksum that
> would have saved you is the one that never existed.

**Why the column is wanted at all:** `SleeperHistoricalDraftSyncService` already
fetches `/v1/draft/{id}/traded_picks` for every draft it walks, `console.info`s the
count and throws the answer away, with a comment saying why — "DraftFact schema has
no metadata column today". The request is already paid for and the data is already
in memory. Draft-day pick trades are the one dynasty asset AllFantasy cannot see:
`future_draft_picks` holds picks traded BETWEEN drafts, and nothing holds picks that
changed hands DURING one.

## Currently parked

### `20260831120000_commissioner_os_t101`

Commissioner OS T-101 — tenancy tables, `League.tenantId` three-step backfill,
partial uniques, GIN index. See `docs/commissioner-os/SCOPE.md`.

✅ **APPLIED TO PRODUCTION 2026-08-31, on the owner's explicit instruction.**
Rehearsed first on a Neon branch cloned from production at HEAD, then applied.
Verified by effect on production rather than by the command's exit status:
116/116 league rows backfilled to the bootstrap tenant, 0 NULL, column NOT NULL,
6 tenancy tables, 4 `leagues_tenantId*` indexes, the FK, and the GIN index.

T-001 was landed first, as the guard requires, with the four roles created
**`NOLOGIN`** — the owner's choice. Nothing connects as them yet, so no password
exists to leak, and every T-001 assertion still holds (the suite asserts
NOSUPERUSER / NOBYPASSRLS / member-of-nothing / owns-nothing, never LOGIN —
checked before relying on it). Verified on production: all four NOLOGIN,
`commish_app` a member of `NONE`, `commish_*` owning 0 tables, and the default
ACLs read back from `pg_default_acl` as `commish_app=arw`, `commish_platform=r`,
`commish_purge=rd`, sequences `commish_app=rU`.

⚠ `ALTER ROLE … LOGIN PASSWORD …` is the one-line follow-up when Phase 3 moves
the app behind `commish_app`. Until then T-102's RLS isolation suite cannot
connect as these roles, which is the accepted cost of holding no credentials.

⚠ **It is recorded in `_prisma_migrations` by hand, not by Prisma**, because
`psql` and Neon connection-string retrieval were both unavailable to the session
that applied it, so the SQL went through the Neon MCP. The row carries the real
`sha256` of `migration.sql` (`63cf8df2…`), so a later `migrate deploy` matches
and skips rather than re-running. **If you edit that file, the checksum no longer
matches and Prisma will complain about a modified applied migration.**

⚠ **The directory is still HERE rather than in `prisma/migrations/`.** That is
harmless — the record simply has no local directory, which is already true of
eight other rows — and it keeps the migration out of every peer's deploy path.
Moving it is safe whenever convenient, since it is already recorded.

### `20260831200000_commissioner_os_t101b_drop_tenant_default`

🛑 **PARKED ON PURPOSE. DO NOT APPLY YET.**

T-101 sets `leagues.tenantId DEFAULT 'allfantasy'` and this drops it. The default
is a deployment-window safety net for the app that is **currently serving**,
whose Prisma client predates the column and whose INSERTs therefore do not
mention it — without the default those hit a NOT NULL violation the minute T-101
lands, taking out league creation and every import path.

Apply this only once the tenant-aware build is **serving traffic** — merged is
not the same as serving. And note it does not weaken the invariant meanwhile:
`schema.prisma` still carries no `@default`, so the generated client makes
`tenantId` required and application code cannot omit it.

### `20260902010000_fact_table_uniqueness`

🛑 **PARKED. NEVER APPLIED ANYWHERE — confirmed, not assumed.** Re-measured on
production 2026-09-04: both discriminator columns absent
(`dw_draft_facts.sourceDraftId`, `dw_transaction_facts.sourceTransactionId`), all
three indexes absent (`dw_matchup_facts_natural_key`,
`dw_draft_facts_source_pick_key`, `dw_transaction_facts_source_key`), no
`_prisma_migrations` row. Same on test.

**Nothing applied and the file is on `main` (`644ef25c0`) — so file and database
agree. This is the state the parking convention is supposed to produce**, and it is
the contrast that makes the `draft_fact_metadata` entry above legible: same author,
same commit, same day, one of them applied out of band and one of them not.

> This section and the `draft_fact_metadata` one were **deleted from this file** by
> the rewrite that added `weekly_matchup_roster_id_text`, leaving one line that made
> a false claim about both. Restored 2026-09-04, when both `migration.sql` files
> were still absent from `main`; recovered onto `main` in `644ef25c0` the same day.

Gives the three warehouse fact tables the uniqueness they have never had.
`dw_draft_facts`, `dw_transaction_facts` and `dw_matchup_facts` are written as
`deleteMany` then `create` with no unique key, so two concurrent runs duplicate
every row and a crash between the two steps leaves a league with nothing.
`dw_season_standing_facts` already has a natural key and uses `upsert` — it is
the worked example the other three should match.

⚠ **It is not the one-line change the finding implied, and the reason is worth
reading before applying.** Two of the three tables have no natural key to put a
constraint on:

* `dw_draft_facts` — the writer dedupes in memory on `sourceDraftId` and then
  **strips that column before persisting**, because none exists. A key without
  it is not merely weaker but wrong: a league with a startup *and* a rookie
  draft in one season has two legitimate rows at the same
  `(leagueId, season, round, pickNumber)`.
* `dw_transaction_facts` — has no source transaction id at all, so a duplicate
  is indistinguishable from a manager adding the same player twice in different
  weeks.

So it adds the missing discriminator columns first, and their indexes are
**partial** (`WHERE … IS NOT NULL`). Legacy rows are never touched — the ids
cannot be backfilled because they were never stored — and only rows written
after the writers populate them are protected. The constraint is therefore inert
until that writer change ships, which is the safe order.

⚠ **One statement removes data**: the `dw_matchup_facts` dedupe, which is the
only table with a complete natural key. Run the counting query in the migration's
header first — zero means the dedupe is a no-op, and a large number is itself the
evidence for the defect.

⚠ **`schema.prisma` is deliberately NOT updated by this file.** Adding these
columns there makes the generated client include them in its DEFAULT SELECT for
every read of those models; against a database that lacks them that is P2022 on
`findMany`, not confined to code that wants the new fields. The order is: apply,
then update `schema.prisma`, then ship writers.

### `20260903222531_weekly_matchup_roster_id_text` — ✅ moved to `prisma/migrations/` 2026-10-03 (see the end of this file)

✅ **APPLIED TO PRODUCTION 2026-09-03, and RECORDED 2026-10-03 16:09:03Z** (it had no
`_prisma_migrations` row until then — see the 2026-10-03 section at the top). `WeeklyMatchup.rosterId Int` → `String`.
One statement: `ALTER COLUMN "rosterId" TYPE TEXT USING "rosterId"::text` —
lossless, every existing Int becomes its exact text form. Verified before (44,538
rows, 0 nulls) and after (44,538 rows, 0 nulls, 0 non-numeric values, all four
indexes including the `leagueId/seasonYear/week/rosterId` unique constraint
intact) via direct query against production.

**Why.** MFL franchise ids are zero-padded strings ("0001"). Stored verbatim as
`LeagueTeam.externalId`, they lose their leading zeros the moment they pass through
this `Int` column — `Number('0001')` is `1`, `String(1)` is `"1"`, which never
matches "0001" again. This is why MFL has no `WeeklyMatchup` writer at all; see
`lib/import-os/collector/index.ts`'s own note (this entry was written as
`lib/fantasy-os/sync/collector/index.ts`; that namespace was renamed by `80849f9c5`
and the old path no longer resolves). Four readers
(`lib/core-app/leagueScoreboard.ts`, `allPlay.ts`, `dash3aPanels.ts`, `leagueHome.ts`)
were already patched around the *symptom* via `lib/core-app/rosterIdMatch.ts`
(`buildRosterIdMap`/`rosterIdsMatch`, a numeric-normalized-alias map) — that fix
stands regardless of this migration and does not need reverting. This migration
removes the *cause*.

🛑 **`schema.prisma` is not updated by the SQL file itself** — it is a separate,
committed code change (writers + every reader across `lib/core-app`, `lib/ai/sim`,
`lib/rankings-engine`, `lib/season-forecast`, `lib/today-actions-engine`, plus
tests) landing through the normal review/batch process, not this file.

✅ **MEASURED, NOT ASSUMED — the sequencing question, resolved by testing rather
than by argument.** An earlier version of this entry required the SQL and the
code to land "together, in one change, on explicit instruction to apply,"
reasoning that applying the SQL alone would leave the (still-Int-typed) deployed
client "expecting Int against a TEXT column (read-side breakage)." That was never
tested, and it is wrong. Two real Prisma clients were pointed at two real Neon
branches to check both directions directly:

- **currently-deployed (Int-typed) client → a branch already migrated to Text**:
  `findMany` succeeds, silently coercing `"1"` back to JS number `1`. `create`
  succeeds, writing a JS number in and getting it stored as text. No error either
  direction.
- **the new (String-typed) client → a branch still on Int**: `findMany` fails
  (`P2032`: "expected non-nullable type String, found incompatible value of
  '1'"). `create` fails (Postgres wire-protocol error). Hard failure, both
  directions.

The reason it is one-directional: Postgres permits an implicit `int → text` cast
in assignment context (a write, or a plain column read) but refuses
`text = integer` in comparison context. Because of that asymmetry, this was
independently re-verified rather than taken on the two-test result alone: every
deployed `WeeklyMatchup` query was censused and confirmed to use `rosterId` only
via `select` or `create`/`createMany` — never in a `where` filter, and there is
no upsert or compound-key lookup on it anywhere — so the comparison-context
failure mode does not exist on code that is actually live.

**Conclusion:** applying this SQL alone, ahead of the schema.prisma + code
change, is safe against currently-deployed code and was the order actually used.
The reverse order — code first — is the dangerous one: total, immediate failure
of every `WeeklyMatchup` read and write until the SQL catches up. The two do not
need to land in the same deploy window.

⚠ **This safety is specific to today's actual data and today's actual queries,
not a general rule about Int→Text migrations.** No MFL writer exists yet, so
nothing is writing a zero-padded `rosterId` under the old (Int-typed) client. A
future change that adds a `where`/upsert on `rosterId`, or a writer producing a
non-plain-digit value, would need this re-checked, not assumed to still hold.
* `dw_draft_facts` — the writer dedupes in memory on `sourceDraftId` and then
  **strips that column before persisting**, because none exists. A key without
  it is not merely weaker but wrong: a league with a startup *and* a rookie
  draft in one season has two legitimate rows at the same
  `(leagueId, season, round, pickNumber)`.
* `dw_transaction_facts` — has no source transaction id at all, so a duplicate
  is indistinguishable from a manager adding the same player twice in different
  weeks.

So it adds the missing discriminator columns first, and their indexes are
**partial** (`WHERE … IS NOT NULL`). Legacy rows are never touched — the ids
cannot be backfilled because they were never stored — and only rows written
after the writers populate them are protected. The constraint is therefore inert
until that writer change ships, which is the safe order.

⚠ **One statement removes data**: the `dw_matchup_facts` dedupe, which is the
only table with a complete natural key. Run the counting query in the migration's
header first — zero means the dedupe is a no-op, and a large number is itself the
evidence for the defect.

⚠ **`schema.prisma` is deliberately NOT updated by either file.** Adding these
columns there makes the generated client include them in its DEFAULT SELECT for
every read of those models; against a database that lacks them that is P2022 on
`findMany`, not confined to code that wants the new fields. The order is: apply,
then update `schema.prisma`, then ship writers.

### `20260902020000_yahoo_connection_identity`

✅ **APPLIED TO PRODUCTION 2026-09-04 16:22:59Z, and recorded.** This section said
"PARKED. NEVER APPLIED ANYWHERE" while the paragraph at the top of this file said
the opposite — the header was updated and the body was not. Verified by effect on
production, not by the record: all three token columns read `is_nullable=YES`,
`userId` exists, `YahooConnection_userId_key` exists, and
`YahooConnection_userId_fkey` exists. It is the most recent row in
`_prisma_migrations` (169 rows).

✅ **RESOLVED BY 2026-10-03 — `schema.prisma` now declares the three token columns nullable
and `userId String? @unique`, and the migration moved to `prisma/migrations/`.** The paragraph
below is the risk as it stood:

🛑 **`schema.prisma` HAS NOT CAUGHT UP, AND THAT IS THE LIVE RISK.** The model still
declares `accessToken`/`refreshToken` as `String` and `tokenExpiresAt` as
`DateTime` — all required — and has no `userId` field at all. Production has all
four changes. `migrate deploy` does not drift-check so deploys are unaffected, but
**`prisma migrate dev` or `prisma db push` will read the database as drifted and
offer to restore `NOT NULL` and drop `userId`** — undoing a deliberate change. This
is harmless only while `YahooConnection` holds 0 rows, which it does today. The
order this file states elsewhere — apply, then `schema.prisma`, then writers — is
stopped at step one.

Demotes `YahooConnection` from a rival CREDENTIAL store to an identity record:
its three token columns become nullable, and it gains the `userId` link to
`app_users` it has never had. No `DELETE`, no `DROP` — six idempotent statements.

**Why there are two stores and only one of them can ever be written.** Yahoo has
exactly one registered redirect URI, `https://www.allfantasy.ai/api/league/yahoo/callback`,
and both entry points now resolve through `getYahooRedirectUri` — so every flow
lands on that one callback, which writes `league_auths`. `/api/auth/yahoo/callback`
therefore never executes, and it is the sole writer of `YahooConnection` and the
sole setter of the two cookies `/api/yahoo/leagues` requires. Production counts
agree: `YahooLeague` 0, `YahooConnection` 0, `league_auths` yahoo row 1.

⚠ **The obvious fix is the wrong one.** Having the live callback write BOTH stores
puts two copies of a *rotating* credential in play, each with its own refresh path
(`YahooLeagueFetchService` → `league_auths`, `/api/yahoo/leagues` → `YahooConnection`).
Yahoo rotates the refresh token on use, so whichever refreshed first would kill the
other copy, and `clearDeadYahooCredentials` would then correctly wipe it and force a
reconnect — breaking the one Yahoo path that works today to revive one that does not.

⚠ **No backfill is possible, which is why `userId` is nullable.** Nothing maps
`yahooUserId` to `app_users.id`; the only link that ever existed was a browser
cookie. Postgres allows many NULLs under a unique index, so one-connection-per-user
is still enforced for every row that has one.

⚠ **The columns are relaxed, not dropped.** Production holds 0 rows but a developer
database may hold real ones, and `DROP COLUMN` is irreversible. Relaxing achieves
the goal at no cost.

**The follow-up is a separate change and the ORDER matters**: the reachable callback
must be able to write the row before any reader depends on it. Pointing
`/api/yahoo/leagues` at a table nothing populates is the `ingestCFBDStats` failure —
worse than the live call it replaces, because it fails silently and looks correct.
### `20260904040000_deleted_league_tombstones`

✅ **APPLIED TO PRODUCTION 2026-09-05 05:37:29Z, and recorded.** Applied on
explicit instruction from the repo owner. Verified by EFFECT on production, not by
the record: six columns with the declared types, `deleted_league_tombstones_pkey` on
`id`, the compound unique
`deleted_league_tombstones_userId_platform_platformLeagueId_key`,
`deleted_league_tombstones_userId_idx`, and `deleted_league_tombstones_userId_fkey`
→ `app_users(id)` ON UPDATE CASCADE ON DELETE CASCADE. The `_prisma_migrations` row
was written by hand with the real sha256 `87cacb1cf8c13107e003f67d1ee88ffddfd7cdb8a089e10678c260a65b56faa5`
(171 rows now), `rolled_back_at` NULL, and **0** rows matching the correct P3009
predicate `finished_at IS NULL AND rolled_back_at IS NULL`. The table is empty, as
expected until the code ships.

Adds one table, `deleted_league_tombstones`. Records that a user removed a
league from their dashboard, so the next import or sync does not silently bring
it back.

**Why it is needed.** `DELETE /api/league/[leagueId]` is a HARD delete. Once the
`League` row is gone, nothing in the database distinguishes "this user never
imported this league" from "this user imported it and threw it away" — so the
next import, a manual `POST /api/league/sync`, or the cron-driven background
import step recreates it. There was already a client-side patch for exactly this
in `app/dashboard/DashboardShell.tsx` (a `sessionStorage` tombstone set), which
dies at tab close and cannot stop a server-side recreate at all. This promotes
that idea to the server.

⚠ **Additive and order-independent, unlike the rosterId change above.** One new
table, no existing table touched, no backfill. Nothing reads or writes it until
the accompanying code ships, so applying it early is a no-op rather than a
break. It was parked because this directory's rule is "apply on explicit
instruction", not because the sequencing is delicate.

**Why a table and not `leagues.deletedAt`** — two independent reasons, either
one sufficient:

- Other users attach to the same `League` row via `RedraftLeagueMember.userId`
  and `LeagueTeam.claimedByUserId`, and `lib/dashboard/get-dashboard-league-list.ts`
  unions all three. A column on `leagues` would hide the league from co-members
  who never asked for that.
- The tombstone must **outlive the row it refers to**, which a column on that
  row cannot do.

Keyed on `(userId, platform, platformLeagueId)` — the EXTERNAL identity, never
`leagues.id`, because a re-import mints a new id and an id-keyed tombstone would
never match. Not season-scoped, because the delete route already removes every
season of a platform league for that user.

**Code that goes with it** (all in the same change):
`lib/league-delete/leagueTombstones.ts` is the only place the key is normalized —
every writer and reader goes through `tombstoneKeyFor`/`tombstoneLookupKey`, so
a platform-casing drift cannot silently stop the matching. Guards live in
`lib/league-sync-core.ts` (`syncLeague`), `lib/sleeper-sync.ts`
(`syncSleeperLeague`) and `lib/league-import/ImportedLeagueCommitService.ts`
(`persistImportedLeagueFromNormalization`). The import page learns about it from
`app/api/leagues/import/discover/route.ts`, which flags each candidate with
`previouslyDeleted`.

⚠ `lib/import-os/collector/enumerate.ts` deliberately has **no** guard (the commit
wrote this as `lib/fantasy-os/sync/collector/enumerate.ts`; that namespace was renamed
by `80849f9c5` and the old path no longer resolves).
With a hard delete the `League` row is gone, so its `groupBy` and its
`resolveLeagueIdsForConnection` fan-out cannot find it; a guard there would be
dead code. That stops being true the day anyone converts this to a soft delete.

### `20260912020000_import_run_attempt`

🛑 **NOT APPLIED.** Written 2026-09-12 for P1 item 7 of the six-provider import
audit — "keep individual import-attempt history instead of overwriting the latest
logical ImportRun". The repo owner chose the child-table option over dropping the
unique key; applying it is still theirs to do.

**What is lost today.** A forced re-import REUSES the `import_runs` row:
`prisma.importRun.update({ where: { idempotencyKey }, ... })`. That reuse is
deliberate and correct — the key is unique so a fresh insert would collide,
deleting the row would discard the audit trail the table exists for, and salting
the key would leave unbounded near-duplicates. But each re-run overwrites the
previous attempt's `status`, `error`, `rawPayloadHash` and `canonicalSummary`. A
league that failed twice then succeeded looks, forever after, like one that
succeeded once.

**Why a child table rather than dropping `idempotencyKey @unique`.** The simpler
option was rejected for three measured reasons:

* the unique key is what turns a double-submit into a clean
  `ImportRunInFlightError` instead of an unhandled 500 (Sentry
  ALLFANTASY-V2-MAIN-K). Dropping it gives that protection away.
* `import_warnings`, `import_review_tasks` and `external_entity_mappings` all
  hang off `runId`. With one row per attempt, "the warnings for this import"
  stops being answerable without first picking an attempt.
* the logical import is an entity readers already join to; splitting it into N
  rows changes what every existing consumer means by "a run".

**Additive only** — one table, one FK, two indexes. No column added to an
existing table, nothing dropped, nothing rewritten. Currently deployed code
cannot observe it, so applying the SQL ahead of the code is safe; the dangerous
direction is the opposite, because a client that knows a table production lacks
raises P2021.

**Order** (same as `weekly_matchup_roster_id_text`): apply the SQL → add the
model to `schema.prisma` and regenerate → ship the writer.

⚠ `attemptNumber` is **not** safe to derive from `count + 1` at write time — two
concurrent writes both read the same count and produce two attempt 3s, the same
race `idempotencyKey` prevents one level up. The unique index on
`(runId, attemptNumber)` makes that a write error rather than silent history
corruption; allocate the number inside the transaction that inserts the row.

⚠ **The model is NOT in `schema.prisma` yet, deliberately.** It was validated
against a COPY (`prisma validate`, with the datasource pinned to an unreachable
sentinel so nothing could connect) — valid, with a deliberately broken variant
confirming the check discriminates. Flipping the real schema before the SQL is
applied is what raises P2021.

---

## 🛑 A ledger row that says "applied" for a table that does not exist

**`20260909130000_decision_os_market_observations`**. Measured 2026-09-12, read-only
against production. **Repo owner's decision the same day: document it, do not fix it yet.**

`_prisma_migrations` records this migration as done. Its `finished_at` is set, it was
not rolled back, and it looks like a normal applied migration. It is not:

| evidence | value |
|---|---|
| `applied_steps_count` | **0** — no SQL statements ran |
| `started_at` vs `finished_at` | **identical to the millisecond** |
| `logs` | empty string |
| the table, in production | **absent**: no `information_schema` match for `market_observation` |
| the migration file | **nowhere on `origin/main`**, in neither this directory nor `prisma/migrations/` |
| code that reads the table | **none**. `marketObservation` in `lib/decision-os/value-v2/*` is an in-memory TypeScript field, with 0 Prisma delegates |

Zero steps with identical timestamps is the signature of
`prisma migrate resolve --applied`, which **marks a migration done without running it**.
Two of these were written ten minutes apart on 2026-09-09.

**The consequence, and why it stays quiet:** `prisma migrate deploy` skips a migration
the ledger says is applied, so **this table will never be created by a normal deploy**.
Nothing breaks today only because nothing reads it.

### If you build the feature that needs this table

1. **Don't trust the ledger. Check the object:**
   `select to_regclass('public.<table_name>')`. Null means it is not there, whatever
   `_prisma_migrations` says.
2. **The fix is to delete that one `_prisma_migrations` row** so the migration runs for
   real. That is a **write to production's migration history**. It belongs to the repo
   owner and is not a routine step. Do it with the same care as applying any migration
   (see the top of this file).
3. **Commit the migration SQL first.** It does not exist anywhere in the repo, so there is
   currently nothing reviewable to re-run.

### The sibling row is a different problem, and must not get the same fix

`20260909140000_decision_os_strategy_state` has the **same** resolve-only signature (0
steps, identical timestamps). But its table, `decision_strategy_states`, **does exist** in
production (10 columns, 2 indexes, 0 rows), and **no model in `schema.prisma` maps to
it**. That makes it an **orphan table**, not a missing one. Deleting its ledger row and
re-running would try to create a table that is already there. Diagnose the object before
touching either row.

⚠ **More broadly: this directory's name is not evidence of anything's state.** Measured
the same day, 11 of the 20 entries here were already applied to production, and 7 applied
migrations existed nowhere in the repo at all. `_prisma_migrations` plus the live object
is the only authority, and as the rows above show, even the ledger alone is not enough.

---

## Parked 2026-09-14: `20260914190000_player_follows`

✅ **APPLIED TO PRODUCTION 2026-09-16 at 18:35Z, and moved to `prisma/migrations/`.** The user
authorised it after Sentry showed the home's Following card and brief failing on the missing table
(`$queryRaw` P2010 / 42P01). Applied second, one minute after `matchup_odds_snapshots` below,
with the same gated run:
- `ALLOW_PROD_MIGRATION=1 node scripts/prisma-migrate-deploy.cjs --prod`, from a worktree at
  `67cc970d3`.
- The run was gated on a fresh `migrate status` whose not-yet-applied list was exactly this
  migration. The status parser was self-tested on 11 cases, including production's real diverged
  output ("The migration have not yet been applied:" beside the 18 ledger-only rows).
- The guard was first confirmed to REFUSE without the flag.
- The SQL was rehearsed on `.env.test` in a rolled-back transaction, and the tables were confirmed
  absent afterwards.

Verified by the object on `ep-curly-block-ad0dlt9o/neondb`:
- the table is present, with 10 columns, 0 rows and 4 indexes (the pkey, the unique index, and
  both lookups, including `lower(name)`);
- the ledger row is finished;
- controls: `leagues` present, a made-up table absent;
- no unfinished, un-rolled-back ledger row (the P3009 predicate).

Deviations from the steps below:
- **Step 2 is done.** `model PlayerFollow` maps every index name. Its canonical DDL was compared
  offline with this SQL and is identical except the `(sport, lower(name))` index, which Prisma
  cannot express. The drift guard does not report that index: measured against production with
  the model in place, it found 0 new items.
- **Step 3 was NOT taken.** The follow is an `INSERT … ON CONFLICT` refresh, and the news lookup
  uses `lower(name)`. Both stay raw SQL.

Original note: retention item 3, "follow a player across every league". The user chose a new
table and kept the decision of when to apply it.

**Additive only**: one table (`player_follows`), one unique index, one lookup index. No
existing table is touched, and there is no backfill. `ROLLBACK.sql` drops it; that drop is
destructive only to follows made after the apply.

**Safe in both orders, unlike the model-first cases above.** The code that reads and writes
the table (`lib/follows/playerFollows.ts`) uses raw SQL, not a Prisma model, and treats a
missing table (42P01) as "follows unavailable":
- the player card falls back to its league watchlist star;
- the home "Following" card is not rendered;
- a follow request gets a 503.

So the code can be deployed before or after this SQL runs. **The model is deliberately NOT in
`schema.prisma`.** Adding it before the apply would raise P2021 in the generated client and
would show as new drift in the schema-drift guard on the next schema push to `main`.

**Order:**
1. Apply this SQL.
2. Add `model PlayerFollow` (`@@map("player_follows")`) to `schema.prisma`.
3. Swap the raw queries in `playerFollows.ts` for the model, in one change.

Verify the apply by the object, not the ledger: `select to_regclass('public.player_follows')`.

---

## Parked 2026-09-14: `20260914230000_chimmy_advice`

✅ **APPLIED TO PRODUCTION 2026-09-16, and moved to `prisma/migrations/`.** The user authorised
it for Chimmy brief item 10 (learn from outcomes). Applied with
`ALLOW_PROD_MIGRATION=1 node scripts/prisma-migrate-deploy.cjs --prod` from a worktree at
`632864c8a`. The run was gated in the same command on a fresh `migrate status` showing exactly
this one migration pending (the guard was first confirmed to REFUSE without the flag).

Verified by the object, with both controls:
- `to_regclass('public.chimmy_advice')` is present;
- `leagues` present, a made-up table absent;
- 3 indexes and 15 columns;
- the ledger row is finished.

The steps below are kept as the record. Deviations:
- **Step 2 is done.** `model ChimmyAdvice` uses MAPPED index names, and its canonical DDL was
  compared offline against this SQL: identical, with a renamed-index control caught.
- **Step 3 was deliberately NOT taken.** The raw `INSERT … ON CONFLICT` refreshes `given_at` in
  one atomic statement, which a Prisma `upsert` does not.

Original note: retention item 6, "decision receipts" for Chimmy's advice. The user chose a new
table and kept the decision of when to apply it.

**Additive only**: one table (`chimmy_advice`), one unique index, one lookup index. No existing
table is touched and there is no backfill. `ROLLBACK.sql` drops it, which destroys only advice
recorded after the apply.

**Only what was SAID is stored.** Whether advice was right, and whether the user followed it,
are resolved at read time from `league_player_weekly_scores`, so no resolver cron comes with it.

**Safe in both orders.** `lib/chimmy-advice/adviceStore.ts` uses raw SQL, not a Prisma model,
and treats a missing table (42P01) as "advice unavailable": the start/sit writer records nothing
and the Receipts card leaves out its Chimmy section. **The model is deliberately NOT in
`schema.prisma`**, for the same P2021 / schema-drift reason as `player_follows` above.

**Order:**
1. Apply this SQL.
2. Add `model ChimmyAdvice` (`@@map("chimmy_advice")`) to `schema.prisma`.
3. Swap the raw queries in `adviceStore.ts` for the model, in one change.

Verify the apply by the object, not the ledger: `select to_regclass('public.chimmy_advice')`.

---

## Parked 2026-09-15: `20260915010000_matchup_odds_snapshots`

✅ **APPLIED TO PRODUCTION 2026-09-16 at 18:34Z, and moved to `prisma/migrations/`.**
- The user authorised it, first, so this week's odds are captured before Thursday's kickoff.
- It was applied the same way as `player_follows` above: gated on `migrate status` listing
  exactly this migration, from a worktree at `67cc970d3`.
- Verified by the object on `ep-curly-block-ad0dlt9o/neondb`: the table is present, with
  13 columns, 0 rows and 3 indexes; the ledger row is finished; the same controls pass.
- **Step 3's model is added** (`model MatchupOddsSnapshot`, mapped index names). Its canonical
  DDL is identical to this SQL, and a renamed-index control was caught.
- The queries stay raw SQL: the sweep's `ON CONFLICT DO NOTHING` keeps the first capture.
- **Step 2, watching a fire, is still owed** after the apply.

Original note: retention item 9, "shareable moments" — weekly upsets. The user chose to save
pre-game win odds in a new table first and kept the decision of when to apply it.

**Additive only**: one table (`matchup_odds_snapshots`), one unique index, one lookup index. No
existing table is touched and there is no backfill.

⚠ **`ROLLBACK.sql` destroys data that cannot be rebuilt.** A pre-game probability cannot be
recomputed after the week is scored (the scored week joins the model's history), so every upset
moment for a captured week is lost with the table.

**Safe in both orders, and the migration IS the switch.** `lib/core-app/matchupOddsSweep.ts` runs
last in `/api/cron/domain-os-refresh` and reads this table first; a missing table (42P01) returns
`odds.unavailable: 1` with no matchup rows read and no write. There is no feature flag: applying
this SQL is what starts the captures, on the next fire outside Sunday–Tuesday 06:00 ET. **The model
is deliberately NOT in `schema.prisma`**, for the same P2021 / schema-drift reason as `player_follows`.

**Order:**
1. Apply this SQL.
2. Watch one fire's `metadata.odds` in `sync_job_runs` for `cron-domain-os-refresh`: `unavailable`
   should read 0 and `written` should be > 0 on a Wednesday–Saturday fire with unplayed weeks.
3. Add `model MatchupOddsSnapshot` (`@@map("matchup_odds_snapshots")`) and swap the raw queries.

Verify the apply by the object, not the ledger: `select to_regclass('public.matchup_odds_snapshots')`.

---

## `20260922200000_ncaaf_identity_provider_id_unique` — ✅ APPLIED 2026-09-22, moved to `prisma/migrations/`

One unique index: `("sport", "rollingInsightsId")` on `PlayerIdentityMap`. Generated with
`prisma migrate diff`, never typed. **No longer parked** — it lives in `prisma/migrations/` and is
recorded in `_prisma_migrations` (finished 2026-09-22 19:18:57Z).

**What it closes.** 99 `rollingInsightsId` values were each held by TWO NCAAF identity rows, all
198 written in one batch at 2026-09-11 12:52:01 UTC, 19ms apart and identical in name, team and
position. `sync_job_runs` shows the cron set firing twice concurrently in that minute. One player
with two identities means a roster, a stat line and a projection can each attach to a different
row. **Code cannot close a race between two processes; only this constraint can.** The 99
duplicates were deleted first (62,706 → 62,607 NCAAF rows).

**Verified by the object, not the ledger**, on `ep-curly-block-ad0dlt9o/neondb`:

```
SELECT indexdef FROM pg_indexes WHERE indexname = 'PlayerIdentityMap_sport_rollingInsightsId_key';
-- CREATE UNIQUE INDEX ... ON public."PlayerIdentityMap" USING btree (sport, "rollingInsightsId")
```

And by EFFECT: a duplicate INSERT inside a self-rolling-back `DO` block was rejected with
`unique_violation` (the control raised a loud failure if the insert had succeeded; 0 probe rows
remain). `schema.prisma` carries the matching `@@unique`, and `db:drift:ci` is back to baseline
(233 items, nothing new) — before that line was added it reported exactly one new item, a
`DROP INDEX` of this index, which is what an applied constraint absent from the model looks like.

`ROLLBACK.sql` drops the index. No data is lost by the rollback; duplicates become possible again.

---

## `20260901220000_domain_os_facts` + `20260903222531_weekly_matchup_roster_id_text` — ✅ moved to `prisma/migrations/` 2026-10-03

Both were hand-applied to production in September (their own headers record it) and then sat
here for a month with **no** `_prisma_migrations` row. On 2026-10-03 at 16:08:55 and 16:09:03 UTC
another session recorded them with `migrate resolve --applied` — 0 steps, `started_at = finished_at`.
The owner then authorised moving the folders. **No SQL was run by the move; it is a pure `git mv`.**

**Verified by the objects, not the ledger**, on `ep-curly-block-ad0dlt9o/neondb`, read-only:

- `domain_os_facts`: all 10 columns with the migration's types and nullability (`confidence`,
  `sampleSize` nullable), and all four indexes, including the load-bearing unique
  `(domain, kind, level, "scopeKey")` that `store.ts`'s upsert needs. Live: 1,470 rows, newest
  `capturedAt` 16:00 that day.
- `"WeeklyMatchup"."rosterId"`: `text NOT NULL`, unique `(leagueId, seasonYear, week, rosterId)`
  intact, 106,704 rows, 0 null, 0 non-numeric.

**The checksums match, so nothing looks modified.** Each ledger row's `checksum` equals the
sha256 of the file as git stores it (LF): `91be2672…` and `91305477…`. The move keeps the
blobs byte-identical. Control: `20261003110000_expand_player_trend_ids` matches its blob the same
way. ⚠ The CRLF working-tree copy on a Windows checkout hashes differently. That is a property of
the checkout, not of the migration, and Linux CI reads the LF blob.

**What the move changes elsewhere.** Production: nothing, because both are recorded and
`migrate deploy` skips them. A FRESH database now gets them in order:
- `domain_os_facts` is all `IF NOT EXISTS`.
- The `rosterId` cast runs after `20260407024117_init` created the column as `INTEGER`, which is
  exactly the drift that left the M19 test database unable to round-trip `WeeklyMatchup`. A
  non-production database still on the integer column is now cured by an ordinary
  `migrate deploy`.

## `20261030140000_team_co_owners` — moved to `prisma/migrations/` as `20261108200000_team_co_owners` (2026-11-08)

`TeamCoOwner` is modelled in `schema.prisma` and read by the co-owner code, but its migration sat
here, so no database built from migrations had `team_co_owners`. Found on staging, where the app
logged missing-table errors. **Unlike the moves above, it has no `_prisma_migrations` row, so the
next `migrate deploy` on a database without it RUNS it.**

- **Renamed** to sort after every migration already on `main`, and every statement made
  `IF NOT EXISTS`. A database that already has the table (for example from `db push`) records the
  migration and changes nothing. Control: the original SQL, run against a database that already
  had the table, failed with `relation "team_co_owners" already exists`, which would have left a
  failed ledger row and blocked every later deploy (P3009).
- **Measured on an empty local Postgres 18** replay of `main`'s history: applying it removed all
  34 `team_co_owners` lines from the history-vs-schema diff and added none; re-running it with the
  table already present succeeded.
- **Staging** (`ep-winter-salad`): no table and no ledger row before this change.
- **Production** (`ep-curly-block`, read-only, 2026-11-08): the table already exists with exactly
  this shape (10 columns, pkey, three foreign keys, three indexes), 0 rows, and **no** ledger row,
  so it was created outside migrate. The next `migrate deploy` there records this migration and
  changes nothing, because every statement is `IF NOT EXISTS`. The original SQL would have FAILED
  there and blocked every later deploy.

## 2026-11-14: `trade_history_indexes` moved, on the owner's instruction

`20261106150000_trade_history_indexes` (#3310) is now
`prisma/migrations/20261114230000_trade_history_indexes`. Its two `@@index` declarations had been in
`schema.prisma` since 2026-11-06, so the post-deploy drift check after
`20261114220000_draft_recommendation_records` reported both as NEW drift. It had no ledger row and
creates only two indexes (`IF NOT EXISTS`, no data change), so the next guarded `migrate deploy` runs
it. It was renamed past the last applied migration so it applies in order. Check
`dw_transaction_facts`' size first (`railway run node scripts/check-table-sizes.mjs`): a plain
`CREATE INDEX` blocks writes to that table while it builds.

## 2026-12-17: four October migrations recovered, and the history replays again

Production applied these four on 2026-10-19, but their files were never committed:
`20261018010000_redraft_lineup_history`, `20261018020000_redraft_history_integrity`,
`20261019010000_sports_stat_coverage` and `20261019020000_stat_correction_observation`. They survived only in a
local backup commit (`82d46e759d8`). Each recovered file's sha256 equals the checksum in production's
`_prisma_migrations`, so `migrate deploy` there matches and skips them. They are in `prisma/migrations/`.

They were missed because nothing replayed the history. It also could not be replayed:
`20261026120000_playoff_entry_finalization` expects `challenge_id`, which production has and a fresh database did
not. `20261026115900_normalize_playoff_bracket_column_casing` renames those columns on a fresh database and does
nothing in production. The `history` job in `.github/workflows/create-league-db.yml` now replays every migration
into an empty database whenever one changes.

⚠ **Replaying is not the same as complete.** After a full replay, `schema.prisma` still describes 57 tables the
history never creates, because they were made with `db push` or are parked here. To build a working database, use
`db push` and then run the raw-SQL migrations, as that workflow does.
