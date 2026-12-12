import { notFound } from 'next/navigation'
import { cookies } from 'next/headers'
import { CommissionerHub } from '@/components/core-app/screens/CommissionerHub'
import { resolveLanguage } from '@/lib/i18n/constants'
import RedraftCoreStandingsHarnessShell from '../redraft-core/standings/RedraftCoreStandingsHarnessShell'
import { HARNESS_LEAGUE_ID, harnessChecklist, harnessCommissioner } from '../redraft-core/standings/fixtures'
import { decideCoreDepth } from '@/lib/core-app/coreDepthAccess'
import { abandonedTeamsFlag, unequalSchedulesFlag } from '@/lib/core-app/commissioner/health'
import { memberActivityFromReads } from '@/lib/core-app/commissioner/activity'
import { buildTaskCards } from '@/lib/core-app/commissioner/tasks'
import { NO_REVIEW_SIGNALS } from '@/lib/core-app/commissioner/signals'
import { commissionerActivityRules, isManagerInactive } from '@/lib/commissioner-hub/activityRules'
import { resolveEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import { hasFeatureAccessForPlans } from '@/lib/subscription/feature-access'
import { capExpiringFlag, capOverFlag } from '@/lib/core-app/commissioner/salaryCapHealthFlags'
import { summarizeSalaryCapHub } from '@/lib/commissioner-hub/salaryCapHubHealth'

const NOW = new Date('2026-10-25T15:00:00Z')
const WEEK_TWO_ACTION = new Date('2026-10-04T15:00:00Z')

function releaseFixture(format: 'guillotine' | 'dynasty' | 'roto', supreme: boolean) {
  const data = harnessCommissioner(true)
  const teams = [
    { id: 'seat-quiet', externalId: 'r-quiet', platformUserId: 'u-quiet', teamName: 'Week Two Team', ownerName: null },
    { id: 'seat-active', externalId: 'r-active', platformUserId: 'u-active', teamName: 'Active Team', ownerName: null },
  ]
  const eliminated = resolveEliminatedTeams({
    choppedRosterIds: format === 'guillotine' ? ['r-quiet'] : [],
    importedProviderIds: [],
    teams,
    rosters: teams.map((t) => ({ id: t.externalId, platformUserId: t.platformUserId })),
  })
  const eligible = teams.filter((team) => !eliminated.teamIds?.has(team.id))
  const rules = commissionerActivityRules({
    status: 'in_season',
    leagueType: format,
    platform: 'allfantasy',
  })
  const members = memberActivityFromReads({
    native: true,
    rows: eligible.map((team) => {
      const lastActionAt = team.id === 'seat-quiet' ? WEEK_TWO_ACTION : NOW
      return {
        teamName: team.teamName,
        managerName: null,
        lastActionAt: lastActionAt.toISOString(),
        status: rules.inactivityExpected && isManagerInactive(lastActionAt, NOW) ? 'inactive' : 'active',
      }
    }),
  }, eligible, NOW, 14)
  const flags = [
    abandonedTeamsFlag({
      managers: members.available ? members.data.rows : null,
      orphanTeams: [],
      totalTeams: eligible.length,
      action: { label: 'View manager activity', href: '#ch-members', external: false },
      stale: null,
    }),
    unequalSchedulesFlag({
      games: [],
      rosterIds: eligible.map((t) => t.externalId),
      teamName: String,
      throughWeek: 5,
      eliminationFormat: format === 'guillotine',
      roto: rules.roto,
      action: null,
    }),
  ]
  const plans = supreme ? ['supreme' as const] : []
  const status = supreme ? 'active' : 'none'
  const tradeFlags = format === 'dynasty' && hasFeatureAccessForPlans(plans, status, 'commissioner_integrity_monitoring')
    ? [{ id: 'hub-release-case', severity: 'high', summary: 'The traded assets have a 65% value gap.', affectedTeamNames: ['Eastside', 'Westside'] }]
    : []
  const tasks = buildTaskCards({
    issues: [],
    flags,
    calendar: [],
    workspace: [],
    signals: { leagueId: data.league.id, values: { ...NO_REVIEW_SIGNALS, tradeFlags } },
  })
  return {
    ...data,
    league: { ...data.league, sport: rules.roto ? 'MLB' : 'NFL', name: rules.roto ? 'QA Roto League' : format === 'guillotine' ? 'QA Guillotine League' : 'QA Dynasty League' },
    roto: rules.roto,
    health: { score: data.health.score, flags },
    members,
    quietManagers: members.available ? members.data.rows.filter((r) => r.status === 'inactive').map((r) => r.name) : [],
    tasks,
    tasksEmptyReason: tasks.cards.length ? null : 'Nothing needs attention right now.',
    depth: decideCoreDepth('commissioner_depth', {
      live: true,
      startsAt: new Date('2026-10-15T04:00:00Z'),
      hasPlan: hasFeatureAccessForPlans(plans, status, 'commissioner_automation'),
    }),
  }
}

/**
 * A Salary Cap league in its offseason: the tag window open, one team over the cap, contracts ending,
 * rollover on — the cap flags, their "Needs you" cards and the cap panel, drawn by the real builders.
 */
function salaryCapFixture(language: string) {
  const data = harnessCommissioner(true)
  const salaryCap = summarizeSalaryCapHub({
    leagueId: data.league.id,
    capYear: 2026,
    baseCap: 250,
    rollover: { enabled: true, max: 25 },
    window: { tagOpen: true, tagEnabled: true, extensionsEnabled: true, seasonOver: true, endsAt: '2027-02-12T04:59:00Z' },
    carry: (unused) => Math.min(25, Math.max(0, unused)),
    teams: [
      { rosterId: 'r1', teamName: 'Gridiron Gurus', cap: 250, committed: 262, deadMoney: 6, expiring: 2, expiringSalary: 41 },
      { rosterId: 'r2', teamName: 'Waiver Wire Warriors', cap: 260, committed: 231, deadMoney: 0, expiring: 1, expiringSalary: 18 },
      { rosterId: 'r3', teamName: 'The Bye Week Bandits', cap: 250, committed: 198, deadMoney: 12, expiring: 0, expiringSalary: 0 },
      { rosterId: 'r4', teamName: 'Fourth and Long', cap: 275, committed: 240, deadMoney: 0, expiring: 3, expiringSalary: 55 },
    ],
  })
  const flags = [
    capOverFlag(salaryCap, { label: '', href: salaryCap.capHref, external: false }, language),
    capExpiringFlag(salaryCap, { label: '', href: salaryCap.contractsHref, external: false }, language),
  ]
  const tasks = buildTaskCards({ issues: [], flags, calendar: [], workspace: [], language })
  return {
    ...data,
    league: { ...data.league, name: 'QA Salary Cap League' },
    health: { score: data.health.score, flags },
    tasks,
    tasksEmptyReason: tasks.cards.length ? null : 'Nothing needs attention right now.',
    salaryCap,
  }
}

/**
 * DB-free render of one league's Commissioner Hub after the 2026-11-14 simplification — the headline
 * answer, the trimmed tiles, "Needs you now", and every other section folded — the REAL screen in the
 * REAL shell, on the redraft harness's SAMPLE league. Unlike /e2e/redraft-core/standings/commissioner it
 * follows the af_lang cookie, so the Spanish can be reviewed. Production is refused by app/e2e/layout.tsx;
 * this check is the redundant second guard.
 */
export default async function CommissionerHubGuidePage({ searchParams }: { searchParams: Promise<{ format?: string; plan?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const language = resolveLanguage((await cookies()).get('af_lang')?.value ?? null)
  const { format, plan } = await searchParams
  if (format === 'salary_cap') {
    return <div className="af-core"><CommissionerHub data={salaryCapFixture(language)} language={language} /></div>
  }
  if (format === 'guillotine' || format === 'dynasty' || format === 'roto') {
    const fixture = releaseFixture(format, plan === 'supreme')
    return <div className="af-core"><CommissionerHub data={fixture} language={language} /></div>
  }
  const data = harnessCommissioner(true)
  return (
    <RedraftCoreStandingsHarnessShell
      active="commissioner"
      sport={data.league.sport ?? "NFL"}
      redraftSport={null}
      leagueId={HARNESS_LEAGUE_ID}
      leagueName={data.league.name}
      checklist={harnessChecklist(new Date())}
    >
      <CommissionerHub data={data} language={language} />
    </RedraftCoreStandingsHarnessShell>
  )
}
