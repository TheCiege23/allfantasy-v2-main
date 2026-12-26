import Link from 'next/link'
import type { ReactNode } from 'react'

import { BrandShield } from '@/components/brand/BrandShield'
import type { LeagueReportMessages } from '@/lib/i18n/league-report-copy'

import '@/components/core-app/af-core.css'
import './af-league-report.css'

/** The page around every step of `/league-health`: the mark home, sign in, and one column. */
export function ReportShell({
  lang,
  signedIn,
  m,
  children,
}: {
  lang: 'en' | 'es'
  signedIn: boolean
  m: LeagueReportMessages
  children: ReactNode
}) {
  return (
    <div className="af-core af-lr" lang={lang}>
      <nav className="af-lr-nav" aria-label="AllFantasy">
        <Link href={lang === 'es' ? '/?lang=es' : '/'} className="af-lr-brand" aria-label={m.home}>
          <BrandShield />
          <span>AllFantasy</span>
        </Link>
        {signedIn ? null : (
          <Link href="/login" className="af-lr-signin">
            {m.signIn}
          </Link>
        )}
      </nav>
      <main className="af-lr-main">{children}</main>
    </div>
  )
}
