import { z } from 'zod'

const lines = z.array(z.string()).max(120)
const outbreakReport = z.object({
  week: z.number().int().positive(), survivors: z.number().int().nonnegative(), zombies: z.number().int().nonnegative(),
  whisperers: z.number().int().nonnegative(), infections: lines, revivals: lines, items: lines, combat: lines,
  danger: lines, roster: lines, extras: lines, prize: z.string().optional(), corrected: z.boolean().optional(),
})
export type OutbreakReport = z.infer<typeof outbreakReport>

export function readOutbreakReport(metadata: Record<string, unknown> | null | undefined, type?: string | null) {
  if (type !== 'host_announcement' || metadata?.zombieWeeklyUpdate !== true) return null
  const result = outbreakReport.safeParse(metadata.outbreakReport)
  return result.success ? result.data : null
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
