import { z } from 'zod'

const lines = z.array(z.string()).max(120)
const outbreakReport = z.object({
  week: z.number().int().positive(), survivors: z.number().int().nonnegative(), zombies: z.number().int().nonnegative(),
  whisperers: z.number().int().nonnegative(), infections: lines, revivals: lines, items: lines, combat: lines,
  danger: lines, roster: lines, extras: lines, prize: z.string().optional(), corrected: z.boolean().optional(),
  // v2 card fields (all optional so reports posted before them still render).
  leagueName: z.string().max(120).optional(),
  sport: z.string().max(16).optional(),
  tier: z.string().max(40).optional(),
  topScorer: z.object({ name: z.string().max(120), points: z.number(), serum: z.boolean() }).optional(),
  weapons: lines.optional(),
  steals: lines.optional(),
  ambush: z.string().max(240).optional(),
  horde: z.object({ status: z.enum(['spreading', 'takeover', 'contained']), takeoverWeek: z.number().int().nullable() }).optional(),
  nextWeek: z.string().max(240).optional(),
})
export type OutbreakReport = z.infer<typeof outbreakReport>

export function readOutbreakReport(metadata: Record<string, unknown> | null | undefined, type?: string | null) {
  if (type !== 'host_announcement' || metadata?.zombieWeeklyUpdate !== true) return null
  const result = outbreakReport.safeParse(metadata.outbreakReport)
  return result.success ? result.data : null
}

/** Survivors' share of the living-vs-horde bar, 0–100. Whisperers count with the horde. */
export function survivorShare(report: Pick<OutbreakReport, 'survivors' | 'zombies' | 'whisperers'>): number {
  const total = report.survivors + report.zombies + report.whisperers
  return total ? Math.round((report.survivors / total) * 100) : 0
}

/** Which event art leads the card: the week's biggest moment. */
export function outbreakHeroArt(report: OutbreakReport): 'horde_victory' | 'infection' | 'revival' | 'ambush' | 'mauling' | 'bashing' {
  if (report.horde?.status === 'takeover' && report.horde.takeoverWeek === report.week) return 'horde_victory'
  if (report.infections.length) return 'infection'
  if (report.revivals.length) return 'revival'
  if (report.ambush) return 'ambush'
  if (report.combat.some(line => /MAUL/i.test(line))) return 'mauling'
  return 'bashing'
}

const MONEY_LINE = /(\$\s?\d|💰|🤑|\bpayouts?\b|\bwinnings?\b|\bprize\b|\bpot\b|\bbuy-?in\b|money won|money left)/i

/** Free leagues never show money: drop any line that talks about it. */
export function stripMoneyLines(lines: readonly string[]): string[] {
  return lines.filter(line => !MONEY_LINE.test(line))
}

/** Historical system reports used explicit headings for prize and ledger sections. */
export function removeFinancialReportCopy(body: string): string {
  let omitSection = false
  return body.split('\n').filter(line => {
    if (/^(?:💰 |🏅 )?(?:THIRD-PARTY WEEKLY PRIZE|WEEKLY WINNINGS|WINNINGS AND INVENTORY|OUTBREAK POINTS|MONEY WON(?: SO FAR)?|MONEY LEFT IN THE POT)(?:\s*[:—-].*)?$/iu.test(line.trim())) {
      omitSection = true
      return false
    }
    if (/^Seasonal ambushes remaining:|^No active Whisperer\./.test(line)) omitSection = false
    if (!line.trim()) omitSection = false
    return !omitSection && !/^External payout records/i.test(line)
  }).join('\n')
}
