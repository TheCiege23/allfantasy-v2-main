import { getIntlLocale } from '@/lib/i18n/constants'
import { Suspense } from 'react'
import Link from 'next/link'
import type { KeeperAdvice, KeeperPick } from '@/lib/keeper/keeperAdvice'
import { keepersMessages } from '@/lib/core-app/messages/keepers'
import type { LanguageCode } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'
import { handoffFor } from '@/lib/core-app/platformLinks'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import './keepers.css'

/**
 * Who to keep for next year's draft (/core/keepers). Every keeper league in the league list opens here once its
 * season is over for you (owner, 2026-12-24), on any platform. The players come from lib/keeper/keeperAdviceLoader;
 * choosing them stays where the league keeps its rosters.
 */
type Props = {
  league: { id: string; platform: string | null; sourceLeagueId: string | null }
  deadlineAt: string | null
  /** The Sleeper league is taking keepers now. */
  open: boolean
  language: LanguageCode
  advice: Promise<KeeperAdvice | null>
}

export function Keepers({ league, deadlineAt, open, language, advice }: Props) {
  const m = messagesFor(keepersMessages, language)
  const native = isNativePlatform(league.platform)
  const handoff = open ? handoffFor({ id: league.id, platform: 'sleeper', sport: null, platformLeagueId: league.sourceLeagueId }, 'league') : null
  const deadline = deadlineAt
    ? new Intl.DateTimeFormat(getIntlLocale(language), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short', timeZone: 'UTC' }).format(new Date(deadlineAt))
    : null

  return (
    <section className="af-card" data-testid="keepers-screen">
      <div className="af-card-body af-keepers">
        <h1>{m.title}</h1>
        {deadlineAt && deadline ? <p>{m.deadline}: <time dateTime={deadlineAt}>{deadline}</time></p> : null}
        <Suspense fallback={<p role="status">{m.loading}</p>}>
          <Advice advice={advice} language={language} />
        </Suspense>
        {handoff ? <a className="af-btn af-btn-primary" href={handoff.href} target="_blank" rel="noopener noreferrer">{m.chooseSleeper}</a> : null}
        {native ? <Link className="af-btn af-btn-primary" href={`/league/${encodeURIComponent(league.id)}?view=keeper`}>{m.chooseHere}</Link> : null}
      </div>
    </section>
  )
}

async function Advice({ advice, language }: Pick<Props, 'advice' | 'language'>) {
  const m = messagesFor(keepersMessages, language)
  const a = await advice
  if (!a) return <p>{m.failed}</p>
  if (a.state === 'none') return <p>{a.why === 'no_team' ? m.noTeam : a.why === 'no_players' ? m.noPlayers : m.noValues}</p>

  const limit = a.limit != null ? m.limit(a.limit) : m.noLimit
  if (a.keep.length === 0) return <p>{m.nobody}</p>
  return (
    <>
      <p>{limit} {a.basis === 'cost' ? m.byCost : m.byValue}</p>
      <Picks picks={a.keep} language={language} testId="keepers-recommended" />
      {a.next.length > 0 ? (
        <>
          <h2>{m.nextTitle}</h2>
          <Picks picks={a.next} language={language} testId="keepers-next" />
        </>
      ) : null}
      {a.costsHidden ? <p className="af-keepers-note">{m.costsHidden}</p> : null}
    </>
  )
}

function Picks({ picks, language, testId }: { picks: readonly KeeperPick[]; language: Props['language']; testId: string }) {
  const m = messagesFor(keepersMessages, language)
  return (
    <ol className="af-keepers-list" data-testid={testId}>
      {picks.map((p) => {
        const why = [p.costRound != null ? m.cost(p.costRound) : null, p.worthRound != null ? m.worth(p.worthRound) : null].filter(Boolean).join(' · ')
        return (
          <li key={p.playerId}>
            <strong>{p.name}</strong>
            {p.position ? <span className="af-keepers-pos">{p.position}</span> : null}
            {why ? <span className="af-keepers-why">{why}</span> : null}
          </li>
        )
      })}
    </ol>
  )
}
