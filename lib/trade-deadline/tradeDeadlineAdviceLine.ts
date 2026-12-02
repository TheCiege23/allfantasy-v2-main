/**
 * One sentence on the league's trade deadline, for trade advice (Chimmy's verdict and its prompt
 * grounding). Owner, 2026-11-30: trade advice in an AllFantasy league never mentioned the deadline.
 *
 * It reads the same server-week countdown the Trade Center shows (`loadTradeDeadlineCountdown`), so the
 * advice cannot disagree with the screen. Null when the league has no deadline or it cannot be read —
 * advice then says nothing about it rather than guessing.
 */
import { loadTradeDeadlineCountdown } from './tradeDeadlineWindow'
import { tradeDeadlineCountdownLabel, type TradeDeadlineCountdown } from './tradeDeadlineCountdown'

export function tradeDeadlineAdviceText(c: TradeDeadlineCountdown | null): string | null {
  if (!c || c.state === 'none') return null
  if (c.state === 'closed') return "The league's trade deadline has passed, so no trade can be made this season."
  const label = tradeDeadlineCountdownLabel(c)
  return label ? `${label.replace(' · ', ', ')}.` : null
}

export async function tradeDeadlineAdviceLine(
  leagueId: string,
  load: typeof loadTradeDeadlineCountdown = loadTradeDeadlineCountdown,
): Promise<string | null> {
  try {
    return tradeDeadlineAdviceText(await load(leagueId))
  } catch {
    return null
  }
}
