'use client'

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
 * Guilly War Room follows the light theme. The other four panels pass neither and render as before.
 */
export function WarRoomTradeGradeLine({ grade, testId, t = (s) => s, themed = false }: {
  grade: SuggestionGrade | null | undefined
  testId: string
  t?: (english: string) => string
  themed?: boolean
}) {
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
      <p className={themed ? 'font-semibold text-[var(--text)]' : 'font-semibold text-white/85'}>
        {t(`League grade: You ${grade.letter} · Them ${grade.partnerLetter}`)}
        {grade.label ? <span className={themed ? 'font-normal text-[var(--text2)]' : 'font-normal text-white/55'}> — {t(grade.label)}</span> : null}
      </p>
      <p className={themed ? 'text-[var(--text2)]' : 'text-white/45'}>
        {t(`You get ${Math.round(grade.getValue).toLocaleString('en-US')} for ${Math.round(grade.giveValue).toLocaleString('en-US')} in league value`)}
      </p>
    </div>
  )
}
