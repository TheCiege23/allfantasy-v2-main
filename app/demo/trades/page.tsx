import { cookies } from 'next/headers'
import { LANG_COOKIE_KEY } from '@/lib/i18n/constants'
import { getDemoLeagueView, isDemoUnavailable } from '@/lib/demo-league/service'
import { DemoUnavailableCard } from '@/components/demo-league/DemoUnavailable'
import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'
import { DemoFrozenMark } from '@/components/demo-league/DemoBanner'
import { DemoTradesScreen } from '@/components/demo-league/DemoScreens'

export const dynamic = 'force-dynamic'

/** The tab title says "live" or "finished week", whichever the banner on the page says. */
export async function generateMetadata() {
  return demoPageMetadata()
}

/*
 * ⚠ NOT THE APP'S Trades SCREEN, ON PURPOSE. That screen is written from the viewer's side of each
 * trade ("Received ⇄ Sent", "partner not identified") and its deadline and grade panels need data the
 * demo does not publish; with no "you" every row read as broken. The demo's own list — inside the
 * app's frame — names both sides plainly. Tried and measured 2026-11-15.
 */
export default async function DemoTradesPage() {
  const [view, cookieStore] = await Promise.all([getDemoLeagueView(), cookies()])
  const language = cookieStore.get(LANG_COOKIE_KEY)?.value
  if (isDemoUnavailable(view)) return <DemoUnavailableCard />
  return (
    <>
      <DemoFrozenMark week={view.frozenWeek} />
      <DemoTradesScreen view={view} language={language} />
    </>
  )
}
