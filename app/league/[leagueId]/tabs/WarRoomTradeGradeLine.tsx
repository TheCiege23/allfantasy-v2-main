'use client'

import { FantasyCalcCredit } from '@/components/attribution/FantasyCalcCredit'
import { mayShowFantasyCalc } from '@/lib/fantasycalc-credit'
import type { SuggestionGrade } from '@/lib/trade-intel/partnerRanking'

/**
 * THE grade on the War Room's trade analyzer, all five War Rooms (2026-09-28/29) — in place of the
 * engines' own accept/reject/neutral verdict. See lib/decision-os/trade/warRoomTradeGrade.ts.
 */
/** Said when the route sent no grade at all (an older server, a failed request) — see below. */
const WAR_ROOM_NO_GRADE_REASON = 'This trade could not be graded just now.'

/**
 * `t` and `themed` are opt-in (Guilly, 2026-12-21): `t` translates the line for a Spanish reader, and
 * `themed` swaps the fixed white text for theme tokens. White on a light panel is unreadable, and the
 * Guilly War Room follows the light theme.
 *
 * `inherit` (redraft, keeper, best ball) drops the fixed white instead and takes the colour of the panel
 * around it: those three follow the theme through their own colour classes, so white text vanished on
 * their light panels too. Dynasty is always dark and passes nothing, so it renders as before.
 */
export function WarRoomTradeGradeLine({ grade, testId, t = (s) => s, themed = false, inherit = false, sport }: {
  grade: SuggestionGrade | null | undefined
  testId: string
  t?: (english: string) => string
  themed?: boolean
  inherit?: boolean
  /** The league's sport: only an NFL grade is made from FantasyCalc values, so only it is credited. */
  sport?: string | null
}) {
  const strong = themed ? 'font-semibold text-[var(--text)]' : inherit ? 'font-semibold' : 'font-semibold text-white/85'
  const label = themed ? 'font-normal text-[var(--text2)]' : inherit ? 'font-normal opacity-80' : 'font-normal text-white/55'
  const soft = themed ? 'text-[var(--text2)]' : inherit ? 'opacity-80' : 'text-white/45'
  /*
   * 🛑 NO GRADE IS "NOT GRADED" (2026-09-29) — never nothing, and never the engine's own verdict. The
   * redraft and dynasty panels printed "Verdict: accept · value 9.4" in this case.
   */
  if (!grade || !grade.graded) {
    return (
      // --warn, not amber-200: pale amber on a light panel was unreadable (keeper audit 2026-11-22).
      <p data-testid={`${testId}-withheld`} className="text-[color:var(--warn)]">
        {t('Not graded:')} {t(grade ? grade.reason : WAR_ROOM_NO_GRADE_REASON)}
      </p>
    )
  }
  return (
    <div data-testid={testId}>
      <p className={strong}>
        {t(`League grade: You ${grade.letter} · Them ${grade.partnerLetter}`)}
        {grade.label ? <span className={label}> — {t(grade.label)}</span> : null}
      </p>
      <p className={soft}>
        {t(`You get ${Math.round(grade.getValue).toLocaleString('en-US')} for ${Math.round(grade.giveValue).toLocaleString('en-US')} in league value`)}
      </p>
      {sport && mayShowFantasyCalc(sport) ? <FantasyCalcCredit /> : null}
    </div>
  )
}
