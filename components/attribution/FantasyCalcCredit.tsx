'use client'

import { Fragment, type CSSProperties } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { FANTASYCALC_NAME, FANTASYCALC_SITE, fantasyCalcCreditMessages } from '@/lib/fantasycalc-credit'
import { messagesFor } from '@/lib/i18n/messages'

const LINE: CSSProperties = { margin: '12px 0 0', fontSize: 12, lineHeight: '20px', color: 'var(--text2, inherit)' }
/* 44px tall for a thumb, without pushing the line apart: the margin takes the padding back. */
const LINK: CSSProperties = {
  display: 'inline-block', lineHeight: '20px', padding: '12px 6px', margin: '-12px -6px', color: 'inherit',
  fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3,
}

function SiteLink() {
  return <a href={FANTASYCALC_SITE} target="_blank" rel="noopener" style={LINK}>{FANTASYCALC_NAME}</a>
}

/**
 * The credit line. Put one beside the values on every screen that shows NFL trade values or a grade made
 * from them (`lib/fantasycalc-credit.ts` says why, and `mayShowFantasyCalc` says for which sports).
 */
export function FantasyCalcCredit({ style }: { style?: CSSProperties }) {
  const { language } = useOptionalLanguage()
  return (
    <p data-fantasycalc-credit="" style={{ ...LINE, ...style }}>
      {messagesFor(fantasyCalcCreditMessages, language).source} <SiteLink />
    </p>
  )
}

/** A sentence that already names FantasyCalc, with the name as the link. Any other sentence is unchanged. */
export function LinkedFantasyCalc({ text }: { text: string }) {
  const parts = text.split(FANTASYCALC_NAME)
  return <>{parts.map((part, i) => <Fragment key={i}>{i > 0 ? <SiteLink /> : null}{part}</Fragment>)}</>
}
