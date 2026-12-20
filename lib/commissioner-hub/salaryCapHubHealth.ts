/**
 * The Commissioner Hub's Salary Cap section (audit 2026-12, item 6d): every team's cap space, the
 * contracts ending this season, the franchise tag / extension window, and what rollover would carry.
 *
 * Every number comes from the same cap maths the cap screens and the renewal use
 * (lib/salary-cap/CapCalculationService.ts) — ./salaryCapHubReads.ts does the reads and hands this
 * module per-team figures it did not compute itself. Nothing here re-derives a cap hit.
 *
 * Pure and client-safe: no Prisma.
 */

export type SalaryCapHubTeam = {
  rosterId: string
  teamName: string | null
  /** This cap year's cap for the team, rollover already in it. */
  cap: number
  /** Contracts counted against this cap year. */
  committed: number
  deadMoney: number
  /** cap − committed − deadMoney. Negative is over the cap. */
  space: number
  /** Contracts whose last season is this cap year. */
  expiring: number
  expiringSalary: number
  /** What the renewal would carry into next season if the season ended now; null when rollover is off. */
  projectedRollover: number | null
}

export type SalaryCapHubHealth = {
  rookieBudgets?: Array<{ rosterId: string; quote: { year: number; amount: number; available: number; auction: boolean } | 'unavailable' | null }>
  capYear: number
  /** The league's base cap this year, before any team's rollover. */
  baseCap: number
  rollover: { enabled: boolean; max: number }
  window: {
    /** The franchise tag window is open right now. */
    tagOpen: boolean
    tagEnabled: boolean
    extensionsEnabled: boolean
    /** The season is over, so expiring contracts are now the commissioner's business. */
    seasonOver: boolean
    /** ISO time the commissioner set for the window to close, when there is one. */
    endsAt: string | null
  }
  /** Most over the cap first, then least space. */
  teams: SalaryCapHubTeam[]
  missingTeams?: number
  /** The cap screens, for the panel's and the flags' links. */
  capHref: string
  contractsHref: string
}

export type SalaryCapHubTeamInput = Omit<SalaryCapHubTeam, 'space' | 'projectedRollover'>

export function summarizeSalaryCapHub(input: {
  capYear: number
  baseCap: number
  rollover: { enabled: boolean; max: number }
  window: SalaryCapHubHealth['window']
  teams: readonly SalaryCapHubTeamInput[]
  /** `rolloverCarry` from CapCalculationService, passed in so this module stays client-safe. */
  carry: (unusedCap: number) => number
  leagueId: string
}): SalaryCapHubHealth {
  const teams = input.teams
    .map((team) => {
      const space = team.cap - team.committed - team.deadMoney
      return { ...team, space, projectedRollover: input.rollover.enabled ? input.carry(space) : null }
    })
    .sort((a, b) => a.space - b.space || String(a.teamName ?? '').localeCompare(String(b.teamName ?? '')))
  const base = `/league/${encodeURIComponent(input.leagueId)}`
  return {
    capYear: input.capYear,
    baseCap: input.baseCap,
    rollover: input.rollover,
    window: input.window,
    teams,
    capHref: `${base}?tab=cap_dashboard`,
    contractsHref: `${base}?tab=cap_contracts`,
  }
}

export const overCapTeams = (health: SalaryCapHubHealth) => health.teams.filter((t) => t.space < 0)
export const teamsWithExpiring = (health: SalaryCapHubHealth) => health.teams.filter((t) => t.expiring > 0)
