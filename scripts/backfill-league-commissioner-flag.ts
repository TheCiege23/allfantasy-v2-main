/**
 * Mark the Sleeper leagues whose importer is already known to be a commissioner.
 *
 * WHY. An import proved who the commissioner was, saved it on their TEAM, and never on the league
 * (`League.isCommissioner`). Imports now save both. This script is for the leagues imported before.
 *
 * WHAT IT CHANGES, AND ONLY THIS
 *   - `League.isCommissioner`, from false to true, on Sleeper leagues.
 *   - where the league's owner holds a team Sleeper marks as a commissioner's. That is already in the
 *     database, refreshed by the regular sync, so nothing is guessed and Sleeper is not called.
 *   - with `--ask-sleeper`, also leagues whose owner holds no team (a commissioner who does not play, or a
 *     co-owner): one public Sleeper read each, and only a definite yes counts.
 *   - each write is guarded on the same facts it was planned from, so a league that changed while this
 *     ran is skipped.
 *
 * 🛑 IT GRANTS NOBODY ANYTHING. Commissioner rights come from owning the league here, or from the team's
 * own flag, and this writes neither. It never touches `LeagueTeam`.
 *
 * ⚠ DRY RUN BY DEFAULT: counts only, no names. To write, pass --apply and --record <file>. Writing to
 * production also needs ALLOW_PROD_BACKFILL=1.
 *
 *     npx tsx scripts/backfill-league-commissioner-flag.ts [--ask-sleeper]
 *     npx tsx scripts/backfill-league-commissioner-flag.ts [--ask-sleeper] --apply --record <file>
 *
 * ROLLBACK. The record file lists every league this set, written before the first change. This turns
 * exactly those back to false (add --apply to write):
 *
 *     npx tsx scripts/backfill-league-commissioner-flag.ts --rollback <file>
 *
 * ⚠ Keep the record file out of git: this repo is public. RE-RUNNABLE: a second run finds nothing to do.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { prisma } from '../lib/prisma'
import { sleeperSaysCommissioner } from '../lib/league-import/sleeper/sleeperCommissioner'
import { getLeagueUsers } from '../lib/sleeper-client'

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { describeTarget, identifyTarget } = require('./db-target-identity.cjs') as {
  describeTarget: (url: string) => string
  identifyTarget: (url: string) => { kind: string }
}

export type FlagRow = {
  id: string
  userId: string
  platformLeagueId: string
  isCommissioner: boolean
  /** Teams in this league claimed by its owner. */
  ownerTeams: { isCommissioner: boolean; role: string | null }[]
}
export type FlagPlan = {
  /** The owner holds a commissioner's team: set the flag. */
  fromTeam: FlagRow[]
  /** The owner holds no team, so only Sleeper can say. */
  askSleeper: FlagRow[]
  /** The owner plays here and is not a commissioner. */
  notCommissioner: number
  alreadySet: number
}

/** PURE: which leagues to mark. */
export function planCommissionerFlagBackfill(rows: readonly FlagRow[]): FlagPlan {
  const plan: FlagPlan = { fromTeam: [], askSleeper: [], notCommissioner: 0, alreadySet: 0 }
  for (const row of rows) {
    // A viewer's row is a seat to watch from, not a team (lib/commissioner/permissions.ts).
    const teams = row.ownerTeams.filter((t) => t.role !== 'viewer')
    if (row.isCommissioner) plan.alreadySet += 1
    else if (teams.some((t) => t.isCommissioner)) plan.fromTeam.push(row)
    else if (teams.length === 0) plan.askSleeper.push(row)
    else plan.notCommissioner += 1
  }
  return plan
}

const people = (rows: readonly FlagRow[]) => new Set(rows.map((r) => r.userId)).size

async function readRows(): Promise<FlagRow[]> {
  const leagues = await prisma.league.findMany({
    where: { platform: { equals: 'sleeper', mode: 'insensitive' } },
    select: {
      id: true, userId: true, platformLeagueId: true, isCommissioner: true,
      teams: { where: { claimedByUserId: { not: null } }, select: { claimedByUserId: true, isCommissioner: true, role: true } },
    },
    orderBy: { id: 'asc' },
  })
  return leagues.map((l) => ({
    id: l.id, userId: l.userId, platformLeagueId: l.platformLeagueId, isCommissioner: l.isCommissioner,
    ownerTeams: l.teams.filter((t) => t.claimedByUserId === l.userId).map((t) => ({ isCommissioner: t.isCommissioner, role: t.role })),
  }))
}

/** One public Sleeper read per league, five at a time. */
async function askSleeper(rows: readonly FlagRow[]) {
  const profiles = await prisma.userProfile.findMany({
    where: { userId: { in: [...new Set(rows.map((r) => r.userId))] } },
    select: { userId: true, sleeperUserId: true },
  })
  const sleeperId = new Map(profiles.map((p) => [p.userId, p.sleeperUserId]))
  const yes: FlagRow[] = []
  let no = 0
  let unknown = 0
  for (let i = 0; i < rows.length; i += 5) {
    const answers = await Promise.all(
      rows.slice(i, i + 5).map(async (row) => {
        const id = sleeperId.get(row.userId)
        return { row, says: id ? sleeperSaysCommissioner(await getLeagueUsers(row.platformLeagueId), id) : undefined }
      }),
    )
    for (const { row, says } of answers) {
      if (says === true) yes.push(row)
      else if (says === false) no += 1
      else unknown += 1
    }
  }
  return { yes, no, unknown }
}

function argValue(name: string): string | null {
  const at = process.argv.indexOf(name)
  return at === -1 ? null : process.argv[at + 1] ?? null
}

async function rollback(file: string, apply: boolean) {
  const ids = (JSON.parse(readFileSync(file, 'utf8')) as { leagueIds?: unknown }).leagueIds
  if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new Error(`${file} is not a record this script wrote.`)
  const where = { id: { in: ids as string[] }, platform: { equals: 'sleeper', mode: 'insensitive' as const }, isCommissioner: true }
  console.log(`In the record: ${ids.length}. Still marked, so would be turned back off: ${await prisma.league.count({ where })}.`)
  if (!apply) return console.log('\nDry run: nothing was written. Pass --apply to write.')
  console.log(`Turned back off: ${(await prisma.league.updateMany({ where, data: { isCommissioner: false } })).count}.`)
}

async function main() {
  const apply = process.argv.includes('--apply')
  const url = process.env.DATABASE_URL ?? ''
  if (!url) throw new Error('DATABASE_URL is not set. Name the database to run against.')
  // Never the URL itself: it carries a password.
  console.log(`Target: ${describeTarget(url)}`)
  if (apply && identifyTarget(url).kind === 'production' && process.env.ALLOW_PROD_BACKFILL !== '1') {
    throw new Error('Refusing to write to PRODUCTION without ALLOW_PROD_BACKFILL=1.')
  }
  if (process.argv.includes('--rollback')) {
    const file = argValue('--rollback')
    if (!file) throw new Error('--rollback needs the record file.')
    return rollback(file, apply)
  }
  const record = argValue('--record')
  if (apply && !record) throw new Error('Refusing to write without --record <file>: it is what a rollback reads.')

  const rows = await readRows()
  const plan = planCommissionerFlagBackfill(rows)
  console.log(`Sleeper leagues: ${rows.length}. Already marked: ${plan.alreadySet}.`)
  console.log(`Owner holds a commissioner's team, to mark: ${plan.fromTeam.length} leagues, ${people(plan.fromTeam)} people.`)
  console.log(`Owner plays here and is not a commissioner, left alone: ${plan.notCommissioner}.`)
  console.log(`Owner holds no team, so only Sleeper can say: ${plan.askSleeper.length} leagues, ${people(plan.askSleeper)} people.`)

  let fromSleeper: FlagRow[] = []
  if (process.argv.includes('--ask-sleeper')) {
    const asked = await askSleeper(plan.askSleeper)
    fromSleeper = asked.yes
    console.log(`  Sleeper says yes, to mark: ${asked.yes.length}, ${people(asked.yes)} people. No: ${asked.no}. Could not say: ${asked.unknown}.`)
  }
  const total = plan.fromTeam.length + fromSleeper.length
  console.log(`\nTotal to mark: ${total} leagues, ${people([...plan.fromTeam, ...fromSleeper])} people.`)
  if (!apply) return console.log('Dry run: nothing was written. Pass --apply --record <file> to write.')

  const save = (leagueIds: string[]) => writeFileSync(record!, JSON.stringify({ at: new Date().toISOString(), leagueIds }, null, 2))
  // Every planned id first, so a run that dies half way can still be rolled back; then only what was written.
  save([...plan.fromTeam, ...fromSleeper].map((r) => r.id))
  const written: string[] = []
  for (const r of plan.fromTeam) {
    const res = await prisma.league.updateMany({
      where: {
        id: r.id, userId: r.userId, isCommissioner: false,
        teams: { some: { claimedByUserId: r.userId, isCommissioner: true, role: { not: 'viewer' } } },
      },
      data: { isCommissioner: true },
    })
    if (res.count === 1) written.push(r.id)
  }
  for (const r of fromSleeper) {
    const res = await prisma.league.updateMany({
      where: { id: r.id, userId: r.userId, isCommissioner: false },
      data: { isCommissioner: true },
    })
    if (res.count === 1) written.push(r.id)
  }
  save(written)
  console.log(`Marked: ${written.length}. Skipped because the league changed while this ran: ${total - written.length}.`)
  console.log(`Record for a rollback: ${record}`)
}

if (require.main === module) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err)
      process.exitCode = 1
    })
    .finally(() => prisma.$disconnect())
}
