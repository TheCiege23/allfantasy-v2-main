import { cookies } from 'next/headers'
import { LANG_COOKIE_KEY } from '@/lib/i18n/constants'
import { notFound } from 'next/navigation'
import { getDemoLeagueView, isDemoUnavailable } from '@/lib/demo-league/service'
import { DemoUnavailableCard } from '@/components/demo-league/DemoUnavailable'
import { demoPageMetadata } from '@/lib/demo-league/demoPageMetadata'
import { DemoFrozenMark } from '@/components/demo-league/DemoBanner'
import { DemoTeamScreen } from '@/components/demo-league/DemoScreens'

export const dynamic = 'force-dynamic'

/** The tab title says "live" or "finished week", whichever the banner on the page says. */
export async function generateMetadata() {
  return demoPageMetadata()
}

export default async function DemoTeamPage(props: { params: Promise<{ slot: string }> }) {
  const { slot: raw } = await props.params
  const slot = Number(raw)
  if (!Number.isInteger(slot) || slot < 1) notFound()
  const [view, cookieStore] = await Promise.all([getDemoLeagueView(), cookies()])
  const language = cookieStore.get(LANG_COOKIE_KEY)?.value
  if (isDemoUnavailable(view)) return <DemoUnavailableCard />
  const team = view.teams.find((t) => t.slot === slot)
  if (!team) notFound()
  return (
    <>
      <DemoFrozenMark week={view.frozenWeek} />
      <DemoTeamScreen view={view} team={team} language={language} />
    </>
  )
}
