import { reserveQuote } from '@/lib/salary-cap/pickReserves'
/**
 * The reads behind ./salaryCapHubHealth.ts, for one Salary Cap league's Commissioner Hub.
 *
 * Cap figures come from `getTotalCapHitForRoster` / `getEffectiveCap` / `rolloverCarry` — the
 * functions the cap screens, the over-the-cap alerts and the renewal use — never a second copy of
 * the rule. Two reads per team, for one league, on a page only its commissioners open.
 *
 * Never throws: null means "no cap section", and the hub renders exactly as it did before.
 */
import { isImportedPlatform } from '@/lib/league/isNativeLeague'
import { prisma } from '@/lib/prisma'
import { getSalaryCapConfig } from '@/lib/salary-cap/SalaryCapLeagueConfig'
import { getEffectiveCap, getTotalCapHitForRoster, rolloverCarry } from '@/lib/salary-cap/CapCalculationService'
import { isFranchiseTagWindowOpen } from '@/lib/salary-cap/FranchiseTagService'
import { summarizeSalaryCapHub, type SalaryCapHubHealth, type SalaryCapHubTeamInput } from './salaryCapHubHealth'

const ACTIVE = ['active', 'tagged', 'option_exercised']

export async function loadSalaryCapHubHealth(leagueId: string): Promise<SalaryCapHubHealth | null> {
  try {
    const config = await getSalaryCapConfig(leagueId)
    // No stored configuration: nothing has a cap yet (configId '' is the unsaved default).
    if (!config?.configId) return null
    const capYear = config.season ?? new Date().getFullYear()

    const [league, rosters, teams, ledgers, contracts] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, status: true, lifecycleState: true, settings: true } }),
      prisma.roster.findMany({
        where: { leagueId },
        select: { id: true, platformUserId: true, redraftRoster: { select: { teamName: true } } },
      }),
      prisma.leagueTeam.findMany({ where: { leagueId }, select: { platformUserId: true, teamName: true, ownerName: true } }),
      prisma.salaryCapTeamLedger.findMany({
        where: { leagueId, configId: config.configId, capYear },
        select: { rosterId: true, rolloverUsed: true },
      }),
      prisma.playerContract.findMany({
        where: { leagueId, configId: config.configId, status: { in: ACTIVE } },
        select: { rosterId: true, salary: true, yearSigned: true, yearsTotal: true },
      }),
    ])
    if (rosters.length === 0) return null

    const teamByUser = new Map(teams.filter((t) => t.platformUserId).map((t) => [t.platformUserId as string, t]))
    const rolloverByRoster = new Map(ledgers.map((l) => [l.rosterId, l.rolloverUsed]))

    const rows: SalaryCapHubTeamInput[] = await Promise.all(
      rosters.filter(r => !isImportedPlatform(league?.platform) || contracts.some(c =>
        c.rosterId === r.id && c.yearSigned <= capYear && c.yearSigned + c.yearsTotal > capYear
      )).map(async (roster) => {
        const charges = await getTotalCapHitForRoster(config, roster.id, capYear)
        const ending = contracts.filter((c) => c.rosterId === roster.id && c.yearSigned + c.yearsTotal - 1 === capYear)
        const team = teamByUser.get(roster.platformUserId)
        return {
          rosterId: roster.id,
          teamName: roster.redraftRoster?.teamName?.trim() || team?.teamName?.trim() || team?.ownerName?.trim() || null,
          cap: getEffectiveCap(config, capYear, rolloverByRoster.get(roster.id) ?? 0),
          committed: charges.totalCapHit,
          deadMoney: charges.deadMoneyHit,
          expiring: ending.length,
          expiringSalary: ending.reduce((sum, c) => sum + c.salary, 0),
        }
      }),
    )

    const health = summarizeSalaryCapHub({
      leagueId,
      capYear,
      baseCap: getEffectiveCap(config, capYear, 0),
      rollover: { enabled: config.rolloverEnabled, max: config.rolloverMax },
      window: {
        tagOpen: isFranchiseTagWindowOpen(config, league),
        tagEnabled: config.franchiseTagEnabled,
        extensionsEnabled: config.extensionsEnabled,
        // The window's own rule for "the season is over", asked with the tag switched on.
        seasonOver: isFranchiseTagWindowOpen({ ...config, franchiseTagEnabled: true, offseasonPhaseEndsAt: null }, league),
        endsAt: config.offseasonPhaseEndsAt ? config.offseasonPhaseEndsAt.toISOString() : null,
      },
      teams: rows,
      carry: (unused) => rolloverCarry(config, unused),
    })
    const rookieBudgets = await Promise.all(rows.map(async r => ({ rosterId: r.rosterId,
      quote: await reserveQuote(prisma, config, r.rosterId).catch(() => 'unavailable' as const) })))
    return { ...health, rookieBudgets, missingTeams: rosters.length - rows.length }
  } catch (error) {
    console.warn('[commissioner hub] salary cap read failed', leagueId, error)
    return null
  }
}
