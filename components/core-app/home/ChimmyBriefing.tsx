import { runSignals } from '@/lib/core-app/homeReview'
import { RunSignalPublisher } from './HomeReview'
import { BriefActions } from './BriefActions'
import Link from 'next/link'
import { Suspense } from 'react'
import { CoreNavIcon } from '../CoreNavIcon'
import { TriageFreeAgentCta } from '../screens/TriageBestAdd'
import type { TriageBookRow } from '../screens/Dash3ATriage'
import type { HomeLoads } from './HomeCards'
import { seasonLead, tradeLead, waiverLead, type LeagueNames } from '@/lib/core-app/chimmyBriefing'
import { oddsWords, type OddsWords } from '@/lib/core-app/oddsWords'
import { defineMessages, messagesFor } from '@/lib/i18n/messages'

const copy = defineMessages({
  en: {
    heading: 'Chimmy’s briefing',
    offers: (n: number) => n === 1 ? 'Review your incoming trade offer' : `Review ${n} incoming trade offers`,
    trade: 'See what managers paid in a recent trade',
    cover: (player: string) => `Check waiver options for ${player}`,
    odds: ({ n, d, end }: OddsWords, sport: string | null, week: number) =>
      `${end === 'over' ? 'Better than' : end === 'under' ? 'Less than' : 'About'} ${n} in ${d} to win the title · ${sport ? `${sport}, week` : 'Week'} ${week}`,
    sport: (code: string) => code === 'NCAAF' ? 'College football' : code === 'NCAAB' ? 'College basketball' : code === 'SOCCER' ? 'Soccer' : code,
    rank: (rank: number, teams: number, record: string) => `Ranked ${rank} of ${teams} (${record}) · Check your playoff path`,
    locale: 'en',
  },
  es: {
    heading: 'Informe de Chimmy',
    offers: (n) => n === 1 ? 'Revisa tu oferta de intercambio' : `Revisa ${n} ofertas de intercambio`,
    trade: 'Consulta el costo de un intercambio reciente',
    cover: (player) => `Busca un agente libre para sustituir a ${player}`,
    odds: ({ n, d, end }, sport, week) =>
      `Probabilidad de ganar el título: ${end === 'over' ? 'más de' : end === 'under' ? 'menos de' : 'cerca de'} ${n} de cada ${d} · ${sport ? `${sport}, semana` : 'Semana'} ${week}`,
    sport: (code) => code === 'NCAAF' ? 'Fútbol americano universitario' : code === 'NCAAB' ? 'Baloncesto universitario' : code === 'SOCCER' ? 'Fútbol' : code,
    rank: (rank, teams, record) => `Puesto ${rank} de ${teams} (${record}) · Consulta tu camino a playoffs`,
    locale: 'es-US',
  },
})

type Props = { loads: HomeLoads; names: LeagueNames; now: Date; language: string }

export async function TradeNote({ loads, names, language, now }: Props) {
  const [offers, trades] = await Promise.all([
    loads.pendingOffers?.catch(() => []), loads.trades.catch(() => []),
  ])
  const lead = tradeLead(names, offers ?? [], trades ?? [], now)
  if (!lead) return null
  const m = messagesFor(copy, language)
  return (
    <Link className="af-brief-note" href={`/core/trades?league=${encodeURIComponent(lead.id)}`}>
      <b>{names.get(lead.id)}</b>
      <span>{lead.count ? m.offers(lead.count) : m.trade} →</span>
    </Link>
  )
}

export async function SeasonNote({ loads, names, language }: Props) {
  const [odds, standings] = await Promise.all([
    loads.titleOdds?.catch(() => []), loads.standings?.catch(() => null),
  ])
  const lead = seasonLead(names, odds ?? [], standings ?? [])
  if (!lead) return null
  const m = messagesFor(copy, language)
  return (
    <Link className="af-brief-note" href={`/core/season-outlook?league=${encodeURIComponent(lead.id)}`}>
      <b>{names.get(lead.id)}</b>
      <span>{lead.kind === 'odds'
        ? m.odds(oddsWords(lead.pct), lead.sport ? m.sport(lead.sport) : null, lead.week)
        : m.rank(lead.rank, lead.teams, lead.record)} →</span>
    </Link>
  )
}

export async function WaiverNote({ loads, names, language, now }: Props) {
  const data = await loads.dash34.catch(() => null)
  const lead = waiverLead(names, (data?.book ?? []) as unknown as TriageBookRow[], now)
  if (!lead) return null
  const m = messagesFor(copy, language)
  const href = `/core/waivers?league=${encodeURIComponent(lead.id)}`
  const depth = await loads.playerDepth?.catch(() => null)
  if (!depth?.unlocked || !lead.injuredId) {
    return (
      <Link className="af-brief-note" href={href}>
        <b>{names.get(lead.id)}</b>
        <span>{m.cover(lead.player)} →</span>
      </Link>
    )
  }
  return (
    <div className="af-brief-note">
      <b>{names.get(lead.id)}</b>
      <span>{m.cover(lead.player)}</span>
      <TriageFreeAgentCta
        key={lead.id + ':' + lead.injuredId}
        leagueId={lead.id}
        leagueName={names.get(lead.id)!}
        baseHref={href}
        injuredId={lead.injuredId}
        auto
        es={m.locale !== 'en'}
        compact
      />
    </div>
  )
}

/** The provider scan can be slow. Each note streams independently from Home and its siblings. */
export function ChimmyBriefing({ isHidden, ...props }: Props & { isHidden: (key: string) => boolean }) {
  return <>
    {isHidden('commish') && <Suspense fallback={null}><HomeRunSignals loads={props.loads} /></Suspense>}
    {props.names.size > 0 && <section className="af-home-brief" aria-label={messagesFor(copy, props.language).heading}>
      <h2><CoreNavIcon navKey="chimmy" />{messagesFor(copy, props.language).heading}</h2>
      <div className="af-brief-list">
        {!isHidden('triage') && <Suspense fallback={null}><WaiverNote {...props} /></Suspense>}
        <BriefActions
          showTrades={!isHidden('trade-band')}
          showWaivers={!isHidden('triage')}
          recent={!isHidden('trade-band') && (
            <Suspense fallback={null}>
              <TradeNote {...props} loads={{ ...props.loads, pendingOffers: undefined }} />
            </Suspense>
          )}
        />
        {!isHidden('season-pulse') && <Suspense fallback={null}><SeasonNote {...props} /></Suspense>}
      </div>
    </section>}
  </>
}

// Reuse the scoped promises even when the optional commissioning panel is off.
// Keep this independent of the active-team list (commissioners may be eliminated).
export async function HomeRunSignals({ loads }: { loads: Pick<HomeLoads, 'issues' | 'dash34'> }) {
  const [data, issues] = await Promise.all([loads.dash34, loads.issues]).catch(() => [null, null] as const)
  if (!data || !issues || data.summary?.source === 'last-known') return null
  const signals = runSignals(issues, data.allLeagues ?? data.leagues ?? [])
  return signals.length ? <RunSignalPublisher signals={signals} /> : null
}
