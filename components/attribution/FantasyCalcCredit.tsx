'use client'

import type { CSSProperties } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'
import { FANTASYCALC_NAME, FANTASYCALC_SITE } from '@/lib/fantasycalc-credit'

/**
 * THE CREDIT FANTASYCALC ASKS FOR: its name, near the numbers, linked to its site.
 *
 * Their Terms of Use ("Use of Data" c and d) want it on every page that shows their values or anything
 * made from them, our "AllFantasy" NFL trade prices and grades included. Put one beside the values on
 * each screen that has them, and only where they are NFL values: FantasyCalc covers no other sport.
 *
 * ⚠ KEEP IT A PLAIN STATEMENT OF SOURCE. The same terms forbid suggesting a partnership or endorsement,
 * so no logo lock-up, no "powered by", no "official".
 */
export const fantasyCalcCreditMessages = defineMessages({
  en: { source: 'NFL trade values:' },
  es: { source: 'Valores de intercambio de la NFL:' },
})

const LINE: CSSProperties = { margin: '8px 0 0', fontSize: 12, lineHeight: '20px', color: 'var(--text2, inherit)' }
/* Tall enough for a thumb without pushing the line apart: the padding is taken back by the margin. */
const LINK: CSSProperties = {
  display: 'inline-block', padding: '12px 6px', margin: '-12px -2px', color: 'inherit',
  fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3,
}

export function FantasyCalcCredit({ style }: { style?: CSSProperties }) {
  const { language } = useOptionalLanguage()
  return (
    <p data-fantasycalc-credit="" style={{ ...LINE, ...style }}>
      {messagesFor(fantasyCalcCreditMessages, language).source}{' '}
      <a href={FANTASYCALC_SITE} target="_blank" rel="noopener" style={LINK}>{FANTASYCALC_NAME}</a>
    </p>
  )
}
