/**
 * Naming FantasyCalc wherever its values, or anything made from them, are shown.
 *
 * Their Terms of Use ("Use of Data" c and d) want the name near the data on every page that shows it,
 * linked to their site. The on-screen parts are in `components/attribution/FantasyCalcCredit.tsx`;
 * emails and share pictures build their own line from the words here.
 *
 * ⚠ A PLAIN STATEMENT OF SOURCE, NOTHING MORE. The same terms forbid suggesting a partnership or an
 * endorsement, so no logo lock-up, no "powered by", no "official".
 */
import { defineMessages } from '@/lib/i18n/messages'

export const FANTASYCALC_NAME = 'FantasyCalc'
export const FANTASYCALC_SITE = 'https://fantasycalc.com'

export const fantasyCalcCreditMessages = defineMessages({
  en: { source: 'NFL trade values:' },
  es: { source: 'Valores de intercambio de la NFL:' },
})

/** One line of plain text for a picture or a text email, where a link cannot be drawn. */
export const FANTASYCALC_CREDIT_TEXT = 'NFL trade values: FantasyCalc.com'

/**
 * Whether a screen for this sport can hold FantasyCalc values. It covers the NFL only; every other sport is
 * priced from AllFantasy's own projections. No sport means a screen that mixes leagues, so it may.
 */
export function mayShowFantasyCalc(sport: string | null | undefined): boolean {
  const s = String(sport ?? '').trim().toUpperCase()
  return s === '' || s === 'NFL'
}

/**
 * Whether a graded trade is priced from FantasyCalc, for a place that has the assets but not the league's
 * sport (a chat card, an email, a share picture). A trade of picks alone counts: those are its pick prices.
 */
export function tradeUsesFantasyCalc(positions: ReadonlyArray<string | null | undefined>): boolean {
  const known = positions.filter((p) => p != null && String(p).trim() !== '')
  return known.length === 0 || known.some(fantasyCalcPricesPosition)
}

/** The positions FantasyCalc prices. Defenders and kickers are priced by AllFantasy's own models. */
export function fantasyCalcPricesPosition(position: string | null | undefined): boolean {
  return ['QB', 'RB', 'WR', 'TE', 'PICK'].includes(String(position ?? '').trim().toUpperCase())
}
