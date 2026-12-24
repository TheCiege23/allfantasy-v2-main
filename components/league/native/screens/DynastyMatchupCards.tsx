'use client'

import { coreUiCopy } from '@/lib/core-app/coreUiCopy'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { matchupConfidenceText, matchupReasonText } from '@/lib/core-app/matchupReasonText'
import { matchupScreenMessages } from '@/lib/core-app/messages/matchupScreen'
import { matchupDetailsMessages } from '@/lib/core-app/messages/matchupDetails'
import { platformLabel } from '@/lib/core-app/platformLinks'
import '@/components/core-app/matchup/af-matchup-guide.css'
import { BannerTip, ProbabilityBar, StarterBoard, TeamCard, differentProjection } from '@/components/core-app/screens/MatchupCards'
import { ReserveRows, SeriesHistory } from '@/components/core-app/screens/MatchupDetails'
import { useMessages } from '@/components/i18n/useMessages'
import { matchupGuideMessages } from '@/lib/core-app/messages/matchupGuide'
import type { MatchupPlayerCell } from '@/lib/core-app/matchup'
import type { MatchupCenterPayload, MatchupPlayerSlot } from '@/lib/matchup-center/types'
import { PirateProtectedBadge } from '@/components/pirate/PirateRosterProtection'
import { NflDraftDeclarationBadge, PlayerNameButton, useNativePlayerCard } from './NativeScreenParts'

type Payload = MatchupCenterPayload

export function DynastyScore({ data }: { data: Payload }) {
  const { left, right, matchupStatus, winProbabilityLeft: probability } = data
  const { language } = useOptionalLanguage()
  const g = useMessages(matchupGuideMessages)
  const context = data.previewContext
  const forecast = context?.winProbability
  const upcoming = matchupStatus === 'upcoming'
  const projected = data.previewScore !== undefined ? data.previewScore :
    left.starters.length && right.starters.length && !left.projectedTotalIncludesFallback && !right.projectedTotalIncludesFallback
      ? { you: left.projectedTotal, opponent: right.projectedTotal } : null
  const a = upcoming ? projected?.you : left.totalPoints
  const b = upcoming ? projected?.opponent : right.totalPoints
  const team = (side: 'left' | 'right') => {
    const t = data[side]
    const estimate = (side === 'left' ? projected?.you : projected?.opponent) ?? null
    const { wins, losses, ties } = t.record
    const count = context?.starterCountsBySide?.[side === 'left' ? 'you' : 'opponent']
    return <TeamCard
      team={t.previewTeam ?? { teamName: t.teamName, avatarUrl: t.avatarUrl, ownerName: t.teamName, isYou: side === 'left',
        record: [wins, losses, ...(ties ? [ties] : [])].join('-') }}
      align={side} points={upcoming ? null : t.totalPoints} projected={estimate}
      afProjected={differentProjection(t.afProjectedTotal, estimate)}
      leftToPlay={matchupStatus === 'live' && (!context || count?.unknown === 0) ? t.remainingStarters : null}
      liveNow={matchupStatus === 'live' && count?.unknown === 0 ? count.live : null}
      scoreProjected={matchupStatus === 'live' ? estimate : null}
    />
  }
  return (
    <div className="af-mu" data-week={matchupStatus}>
      {data.conceptOverlay ? <p className="nls-overlay">{data.conceptOverlay}</p> : null}
      <section className="af-frame af-mu-h2h" aria-label="Score"
        data-leader={a == null || b == null || a === b ? undefined : a > b ? 'you' : 'opponent'}>
        {team('left')}
        <div className="af-mu-centre">
          <div className="af-label af-mu-centre-label">
            {context ? coreUiCopy('Win probability', language) : 'AF win probability'}
            <BannerTip showsAf={upcoming && (differentProjection(left.afProjectedTotal, projected?.you) != null || differentProjection(right.afProjectedTotal, projected?.opponent) != null)} />
          </div>
          {probability != null ? <ProbabilityBar probability={probability} /> :
            <p className="af-mu-centre-why">{forecast && !forecast.available ? matchupReasonText(forecast.reason, language) : 'Win probability unavailable'}</p>}
          {forecast?.available && probability != null ? (
            <details className="af-mu-centre-why af-mug-sure">
              <summary>{g.howSure}</summary>
              {matchupReasonText(forecast.data.detail, language)} · {matchupConfidenceText(forecast.data.confidence, language)}
            </details>
          ) : null}
          {matchupStatus === 'final' ? <strong>Final</strong> : null}
        </div>
        {team('right')}
        {context?.scoreNote ? <p className="af-mu-basis">{matchupReasonText(context.scoreNote, language)}</p> : null}
      </section>
    </div>
  )
}

function asCell(p: MatchupPlayerSlot | null, sport: string, showPoints: boolean): MatchupPlayerCell | null {
  if (!p) return null
  const o = p.outlook
  const injury = /^(active|healthy|none)$/i.test(p.injuryStatus ?? '') ? null : p.injuryStatus
  const out = /^(out|o|ir|injured reserve|suspended|sus|susp|pup|na)$/i.test(injury ?? '')
  const provider = o?.providerProjection
  return {
    sport, playerId: p.playerId, sleeperId: null, name: p.name, empty: !p.playerId,
    team: p.team, position: p.position, imageUrl: p.headshotUrl, gameState: p.gameStatus,
    projected: p.hasRealProjection ? p.projectedPoints : p.afProjectedPoints ?? provider?.points ?? null,
    afEngine: p.afProjectedPoints, actual: p.currentPoints,
    unavailable: p.opponent === 'BYE' ? 'bye' : out ? 'out' : null,
    injury: out ? null : injury, designation: out ? injury : null, injuryDetail: p.newsBlurb ?? undefined,
    opponentClub: p.opponent === 'BYE' ? null : p.opponent, home: o?.homeAway === 'home',
    kickoff: o?.kickoffTimeIso, defenseRank: o?.opponentRank ?? undefined, weather: o?.weather ?? undefined,
    ...p.preview,
    ...(!showPoints || p.scoreUnavailable ? { actual: null } : {}),
  }
}

type BoardProps = {
  data: Payload
  sport: string
  declarations?: ReadonlySet<string>
  protectedWeek: (side: 'left' | 'right', id?: string | null) => number | undefined
}

export function DynastyStarters({ data, sport, declarations, protectedWeek }: BoardProps) {
  const openCard = useNativePlayerCard(sport)
  const { language } = useOptionalLanguage()
  const m = useMessages(matchupScreenMessages)
  const details = useMessages(matchupDetailsMessages)
  const scoring = data.previewContext?.playerScoring
  const actuals = scoring?.available ?? (data.matchupStatus !== 'upcoming')
  const show = data.native?.playerPointsAvailable ?? true
  const extras = (p: MatchupPlayerSlot | null, side: 'left' | 'right') => {
    if (!p?.playerId) return
    const ref = { id: p.playerId, name: p.name, position: p.position, team: p.team, imageUrl: p.headshotUrl }
    const week = protectedWeek(side, p.playerId)
    return {
      nameSlot: <>
        <PlayerNameButton name={p.name} refAttrs={openCard.refAttrs(ref)} onOpen={el => openCard(ref, el)}>
          {p.name}
        </PlayerNameButton>
        {declarations?.has(p.playerId) ? <NflDraftDeclarationBadge /> : null}
        {week ? <PirateProtectedBadge week={week} /> : null}
      </>,
      providerLabel: p.afProjectedPoints == null && p.outlook?.providerProjection ? 'Sleeper' : undefined,
      extra: p.outlook?.gamesThisWeek != null ? <div className="af-mu-half-sub">{p.outlook.gamesThisWeek} games this week</div> : null,
    }
  }
  const slots = Array.from({ length: Math.max(data.left.starters.length, data.right.starters.length) }, (_, i) => {
    const l = data.left.starters[i] ?? null
    const r = data.right.starters[i] ?? null
    const slotLabel = l?.slotLabel ?? r?.slotLabel ?? l?.position ?? r?.position ?? '—'
    return { slotLabel, you: asCell(l, sport, show), opponent: asCell(r, sport, show) }
  })
  return <>
    {sport === 'NFL' && slots.some(s => s.you?.defenseRank || s.opponent?.defenseRank) ?
      <p className="af-mu-key">{details.defenseKey}</p> : null}
    <StarterBoard slots={slots} live={actuals} sport={sport} bestBall={data.previewContext?.bestBall} notes={<>
      {data.previewContext?.identityNote ? <p className="af-mu-identity-gap">{data.previewContext.identityNote}</p> : null}
      {scoring ? <p className="af-mu-note af-mu-note--lead">{scoring.available
        ? m.livePoints(platformLabel(scoring.data.source), scoring.data.playersScored)
        : matchupReasonText(scoring.reason, language)}</p> : null}
    </>} extras={i => ({
      left: extras(data.left.starters[i], 'left'),
      right: extras(data.right.starters[i], 'right'),
    })} />
    <ReserveRows reserves={data.reserves} sport={sport} you={data.left.teamName} opponent={data.right.teamName}
      renderName={(p, name) => {
        const ref = { id: p.id, name, position: p.position ?? '', team: p.team ?? null, imageUrl: p.imageUrl ?? null }
        return p.name ? <PlayerNameButton name={name} refAttrs={openCard.refAttrs(ref)} onOpen={el => openCard(ref, el)}>{name}</PlayerNameButton> : name
      }} />
  </>
}

export function DynastyHistory({ data }: { data: Payload }) {
  const g = useMessages(matchupGuideMessages)
  return <SeriesHistory headToHead={data.headToHead} title={g.historyTitle} opponent={data.right.teamName} season={data.season} />
}
