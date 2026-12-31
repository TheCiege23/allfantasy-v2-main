'use client'

/**
 * Big Brother league home in the specialty-league design
 * (design-refs/native-league-handoff/specialty-leagues/bigbrother/: BigBrotherHome,
 * BigBrotherEviction, MobileBigBrother). Presentation only — every value comes from
 * /api/leagues/[leagueId]/big-brother/summary; nominations post to the existing route.
 *
 * 🛑 Sealed ballots: the eviction moment shows the result and, only when the league shows exact
 * totals, the per-nominee count. Who voted for whom is never in the payload (PRD §5.5).
 */

import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { getIntlLocale } from '@/lib/i18n/constants'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  SpecialtyCard,
  SpecialtyCountdown,
  SpecialtyFeed,
  SpecialtyGrid,
  SpecialtyHero,
  SpecialtyReplayButton,
  SpecialtyRules,
  SpecialtyShell,
  SpecialtyTag,
  specialtyAsset,
  specialtyAvatarColor,
  specialtyInitials,
  spStyles as sp,
  usePrefersReducedMotion,
  type SpecialtyFeedItem,
  type SpecialtyTone,
} from '@/components/league/specialty/SpecialtyShell'
import type { BigBrotherHomeExtras } from '@/lib/league-specialty/bigBrotherHome'
import type { BigBrotherSummary, BigBrotherUserStatus } from './types'
import { bigBrotherDeadlineLabel } from './bigBrotherCopy'
import bb from './big-brother-specialty.module.css'

const BB_PHASE_STEPS = ['HOH', 'Nominations', 'Veto comp', 'Veto meeting', 'Eviction vote', 'Live eviction'] as const
const BB_PHASE_STEPS_ES = ['Jefe de la casa', 'Nominaciones', 'Prueba de Veto', 'Reunión de Veto', 'Voto de expulsión', 'Expulsión'] as const

export type BigBrotherSpecialtySummary = BigBrotherSummary & { home?: BigBrotherHomeExtras | null }

const asset = (f: string) => specialtyAsset('bigbrother', f)

const STATUS_TAG: Record<BigBrotherUserStatus, { label: string; tone: SpecialtyTone }> = {
  HOH: { label: 'HOH', tone: 'gold' },
  VETO_WINNER: { label: 'Veto', tone: 'acc' },
  NOMINATED: { label: 'Nominee', tone: 'pink' },
  VETO_PLAYER: { label: 'Safe', tone: 'safe' },
  SAFE: { label: 'Safe', tone: 'safe' },
  JURY: { label: 'Jury', tone: 'muted' },
  ELIMINATED: { label: 'Evicted', tone: 'muted' },
}
const STATUS_TAG_ES: Record<BigBrotherUserStatus, string> = {
  HOH: 'Jefe', VETO_WINNER: 'Veto', NOMINATED: 'En riesgo', VETO_PLAYER: 'A salvo', SAFE: 'A salvo', JURY: 'Jurado', ELIMINATED: 'Expulsado',
}

/** Vote reveal: tick k shows nominee i at min(final, k - i); one vote at a time. */
export function revealCounts(finals: readonly number[], tick: number): number[] {
  return finals.map((f, i) => Math.max(0, Math.min(f, tick - i)))
}
export function revealTicks(finals: readonly number[]): number {
  return finals.reduce((m, f, i) => Math.max(m, f + i), 0)
}

function Avatar({ id, name, url, size = 44, className = '' }: { id: string; name: string; url?: string | null; size?: number; className?: string }) {
  return (
    <span className={`${sp.av} ${className}`} style={{ background: specialtyAvatarColor(id), width: size, height: size }} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" /> : specialtyInitials(name)}
    </span>
  )
}

/**
 * How a tied eviction vote is settled, in the league's own setting.
 *
 * ⚠ THIS USED TO SAY "THE HOH ONLY VOTES TO BREAK A TIE" FOR EVERY LEAGUE. The default is
 * `season_points` (BigBrotherLeagueConfig): the tied nominee with fewer season points goes home and
 * the HOH never votes. Only `hoh_vote` leagues give the HOH a tie-breaking vote.
 */
export function bbTieBreakRule(mode: string | null | undefined, es = false): string {
  if (es) {
    if (mode === 'hoh_vote') return 'El jefe de la casa solo vota para desempatar.'
    if (mode === 'random') return 'Un empate se decide al azar.'
    if (mode === 'commissioner') return 'El comisionado decide un empate.'
    return 'En un empate se va el nominado con menos puntos de temporada.'
  }
  if (mode === 'hoh_vote') return 'The HOH only votes to break a tie.'
  if (mode === 'random') return 'A tie is broken at random.'
  if (mode === 'commissioner') return 'The commissioner breaks a tie.'
  return 'A tie sends home the nominee with fewer season points.'
}

/** The HOH's own card. At the final three the HOH casts the only eviction vote (BigBrotherVoteEngine). */
export function bbHohWeekBody(mode: string | null | undefined, remaining: number | null | undefined, es = false): string {
  if (es) {
    if (remaining === 3) return 'Eliges tú: los otros dos equipos quedan nominados y solo tú votas.'
    if (mode === 'hoh_vote') return 'Nominas a dos equipos. Solo votas para desempatar.'
    return 'Nominas a dos equipos. No votas en la expulsión.'
  }
  if (remaining === 3) return 'You name two nominees, then cast the only eviction vote.'
  if (mode === 'hoh_vote') return 'You name two nominees. You only vote to break a tie.'
  return 'You name two nominees. You don’t vote at the eviction.'
}

/** The finale: as many houseguests left as the finale format holds (BigBrotherJuryCenter's own test). */
function finaleSize(s: BigBrotherSpecialtySummary): number {
  return s.config.finaleFormat === 'final_3' ? 3 : 2
}
function isFinale(s: BigBrotherSpecialtySummary): boolean {
  const left = s.remainingCount ?? 0
  return left > 0 && left <= finaleSize(s)
}

/** The houseguests still in the house, for the finale. */
function wallFinalists(s: BigBrotherSpecialtySummary) {
  return (s.memoryWall ?? []).filter((h) => h.status !== 'ELIMINATED' && h.status !== 'JURY')
}

function yourRound(s: BigBrotherSpecialtySummary, es: boolean): { title: string; body: string } {
  const st = s.myStatus
  const ballot = s.ballot
  const say = (title: string, body: string, titleEs: string, bodyEs: string) => (es ? { title: titleEs, body: bodyEs } : { title, body })
  const winner = s.home?.winnerRosterId
  if (winner && winner === s.myRosterId) return say('You won the house', 'You’re the Big Brother winner and the league champion.', 'Ganaste la casa', 'Eres el ganador de Big Brother y el campeón de la liga.')
  if (winner) return say('The season is over', 'The jury has chosen its winner.', 'La temporada terminó', 'El jurado ya eligió al ganador.')
  if (!st) return say('You’re watching this house', 'You don’t have a houseguest in this league.', 'Estás viendo esta casa', 'No tienes equipo en esta liga.')
  // No round yet (2026-11-23): it said "You’re safe this week" before any round existed.
  if (!s.cycle) {
    return s.home?.stage === 'waiting_for_draft'
      ? say('The house opens after your draft', 'Round 1 starts on its own once every team has its players.', 'La casa abre después del draft', 'La ronda 1 empieza sola cuando todos los equipos tengan jugadores.')
      : say('The house opens soon', 'You’ll see your part here when round 1 begins.', 'La casa abre pronto', 'Verás tu papel aquí cuando empiece la ronda 1.')
  }
  if (st === 'ELIMINATED') return say('You’ve been evicted', 'Your team no longer plays this season.', 'Te expulsaron', 'Tu equipo ya no juega esta temporada.')
  if (st === 'JURY') {
    return isFinale(s)
      ? say('Cast your finale vote', 'You and the jury choose the winner.', 'Vota en la final', 'Tú y el jurado eligen al ganador.')
      : say('You’re on the jury', 'You vote for the winner in the finale.', 'Estás en el jurado', 'Votas por el ganador en la final.')
  }
  if (isFinale(s)) return say('You made the finale', 'The jury decides. There’s nothing left for you to do.', 'Llegaste a la final', 'Decide el jurado. Ya no tienes que hacer nada.')
  if (st === 'HOH') return say('You’re Head of Household', bbHohWeekBody(s.config.evictionTieBreakMode, s.remainingCount), 'Eres jefe de la casa', bbHohWeekBody(s.config.evictionTieBreakMode, s.remainingCount, true))
  if (st === 'NOMINATED') return say('You’re on the block', 'Win the Veto or hope the house keeps you.', 'Estás nominado', 'Gana el Veto o espera que la casa te salve.')
  if (st === 'VETO_WINNER') return say('You hold the Veto', 'You can save one nominee at the Veto meeting.', 'Tienes el Veto', 'Puedes salvar a un nominado en la reunión de Veto.')
  if (ballot?.canVote) return say('You’re safe and you vote this round', 'Your eviction ballot is private until the season ends.', 'Estás a salvo y votas esta ronda', 'Tu voto es privado hasta que termine la temporada.')
  // Before the Head of Household is decided nobody is safe yet: everyone is playing for it.
  if (s.cycle.phase === 'HOH_OPEN') {
    return s.home?.fantasyWeek
      ? say('Set your lineup', `The top score in Week ${s.home.fantasyWeek} becomes Head of Household.`, 'Pon tu alineación', `El mejor puntaje de la semana ${s.home.fantasyWeek} será jefe de la casa.`)
      : say('You’re playing for Head of Household', 'The winner is safe and names two nominees.', 'Juegas por ser jefe de la casa', 'El ganador queda a salvo y nomina a dos equipos.')
  }
  return say('You’re safe this round', 'You’re not nominated. Your ballot stays private until the season ends.', 'Estás a salvo esta ronda', 'No estás nominado. Tu voto es privado hasta que termine la temporada.')
}

export function BigBrotherSpecialtyHome({
  leagueId,
  summary,
  onChanged,
  onOpenBallot,
  yourMove,
}: {
  leagueId: string
  summary: BigBrotherSpecialtySummary
  /** The decision this viewer owes right now (use the Veto, name a replacement), shown above everything else. */
  yourMove?: ReactNode
  /** Re-load the summary after an action (nominations). */
  onChanged?: () => void
  onOpenBallot?: () => void
}) {
  const es = useOptionalLanguage().language === 'es'
  const t = (en: string, spanish: string) => (es ? spanish : en)
  const steps = es ? BB_PHASE_STEPS_ES : BB_PHASE_STEPS
  const home = summary.home ?? null
  const names = summary.rosterDisplayNames ?? {}
  const nameOf = (id: string | null | undefined) => (id ? names[id] ?? t('A houseguest', 'Un participante') : '—')
  const cycle = summary.cycle
  /** A season AllFantasy plays (a round is decided by a fantasy week), not a house the commissioner moves by hand. */
  const played = home?.stage != null && home.stage !== 'by_hand'
  const winnerId = home?.winnerRosterId ?? null
  const step = home?.phaseStep ?? -1
  const total = summary.totalRosterCount ?? summary.memoryWall?.length ?? 0
  const remaining = summary.remainingCount ?? total
  // The league name is in the workspace header already; as the hero title a long one ran to seven lines on a phone.
  const title = 'Big Brother'
  const finale = isFinale(summary)
  const juryHref = `/league/${encodeURIComponent(leagueId)}?view=bb_jury`
  const wall = summary.memoryWall ?? []
  const avatarOf = new Map(wall.map((w) => [w.rosterId, w.avatarUrl]))
  const tagFor = (h: { rosterId: string; status: BigBrotherUserStatus }) => {
    const out = h.status === 'ELIMINATED' || h.status === 'JURY'
    const known = STATUS_TAG[h.status] ?? STATUS_TAG.SAFE
    // Before the Head of Household is decided nobody is safe, so nobody is called safe.
    const open = !cycle || cycle.phase === 'HOH_OPEN'
    const base =
      h.rosterId === winnerId ? { label: t('Winner', 'Ganador'), tone: 'gold' as SpecialtyTone }
        : finale && !out ? { label: t('Finalist', 'Finalista'), tone: 'gold' as SpecialtyTone }
          : open && known.label === 'Safe' ? { label: t('In the house', 'En la casa'), tone: 'muted' as SpecialtyTone }
            : { label: es ? STATUS_TAG_ES[h.status] ?? STATUS_TAG_ES.SAFE : known.label, tone: known.tone }
    const plain = h.status === 'SAFE' || h.status === 'VETO_PLAYER'
    if (h.rosterId !== summary.myRosterId || out) return base
    // Your own tile says what you are (2026-11-23: it always read "You", hiding Nominee or Veto).
    return plain && !finale ? { label: t('You', 'Tú'), tone: 'acc' as SpecialtyTone } : { label: `${t('You', 'Tú')} · ${base.label}`, tone: base.tone }
  }
  const mine = yourRound(summary, es)
  const headline = winnerId
    ? t(`${nameOf(winnerId)} won the house`, `${nameOf(winnerId)} ganó la casa`)
    : finale
      ? t(`Finale · final ${remaining}`, `Final · quedan ${remaining}`)
      : cycle ? `${t('Round', 'Ronda')} ${cycle.week}${step >= 0 ? ` · ${steps[step]}` : ''}`
        : home?.stage === 'waiting_for_draft' ? t('Opens after your draft', 'Abre después del draft') : t('The house opens soon', 'La casa abre pronto')
  /*
   * What the clock counts to. A Head of Household competition has no deadline in a season AllFantasy plays: the games
   * of its week decide it, so the clock names that week instead of showing "Not scheduled yet".
   */
  const waitsForGames = Boolean(!finale && cycle?.phase === 'HOH_OPEN' && home?.fantasyWeek)
  const deadline = home?.nextDecision ?? null
  const clock = winnerId ? null
    : finale
      ? { label: home?.finaleClosesAt ? t('Jury vote closes', 'Cierra el voto del jurado') : t('Finale', 'Final'), at: home?.finaleClosesAt ?? null, caption: t('The jury votes for the winner', 'El jurado elige al ganador'), fallback: undefined }
      : waitsForGames
        ? { label: t('Head of Household', 'Jefe de la casa'), at: null, caption: t(`Decided when the Week ${home!.fantasyWeek} games are final`, `Se decide al terminar los juegos de la semana ${home!.fantasyWeek}`), fallback: `${t('Week', 'Sem.')} ${home!.fantasyWeek}` }
        : deadline
          ? { label: bigBrotherDeadlineLabel(deadline.label, es), at: deadline.at, caption: new Date(deadline.at).toLocaleString(es ? getIntlLocale('es') : undefined, { weekday: 'long', hour: 'numeric', minute: '2-digit' }), fallback: undefined }
          : { label: t('Next decision', 'Próxima decisión'), at: null, caption: home?.stage === 'waiting_for_draft' ? t('After your draft', 'Después del draft') : t('Not scheduled yet', 'Sin fecha todavía'), fallback: undefined }
  const finalists = wallFinalists(summary)

  const feed: SpecialtyFeedItem[] = (home?.feed ?? []).map((e) => ({
    id: e.id,
    icon: asset(e.kind === 'hoh' ? 'icon-hoh.svg' : e.kind === 'veto' ? 'icon-veto.svg' : 'icon-evict.svg'),
    title: e.kind === 'hoh' ? t(`${nameOf(e.rosterId)} won HOH`, `${nameOf(e.rosterId)} es jefe de la casa`) : e.kind === 'veto' ? t(`${nameOf(e.rosterId)} won the Veto`, `${nameOf(e.rosterId)} ganó el Veto`) : t(`${nameOf(e.rosterId)} was evicted`, `${nameOf(e.rosterId)} fue expulsado`),
    sub: `${t('Round', 'Ronda')} ${e.week}`,
  }))

  const juryWords =
    summary.config.juryStartMode === 'when_remaining'
      ? t('when only a few houseguests are left', 'cuando quedan pocos equipos')
      : summary.config.juryStartMode === 'fixed_week'
        ? t('at a set round', 'en una ronda fija')
        : t('after a set number of evictions', 'después de cierto número de expulsiones')
  // 🛑 A "themed challenge" is a draw: nothing in the app plays one, so a season AllFantasy runs says what it does.
  const drawn = summary.config.challengeMode === 'ai_theme'
  const hohRule =
    played
      ? drawn
        ? t('HOH is drawn at random among eligible houseguests once the week’s games are final.', 'El jefe de la casa se sortea entre los equipos elegibles al terminar los juegos de la semana.')
        : t('Top fantasy score among eligible houseguests wins HOH.', 'El mejor puntaje entre los equipos elegibles es jefe de la casa.')
      : summary.config.challengeMode === 'hybrid'
        ? t('HOH goes to the best fantasy score plus the week’s challenge.', 'El jefe de la casa sale del mejor puntaje más el reto de la semana.')
        : drawn
          ? t('HOH goes to the winner of the week’s themed challenge.', 'El jefe de la casa es quien gana el reto de la semana.')
          : t('Top fantasy score among eligible houseguests wins HOH.', 'El mejor puntaje entre los equipos elegibles es jefe de la casa.')
  const vetoRule = played && drawn
    ? t('The Veto is drawn at random among its players and can save a nominee.', 'El Veto se sortea entre los que juegan y puede salvar a un nominado.')
    : played
      ? t('The Veto player with the best single starter wins the Veto and can save a nominee.', 'Gana el Veto quien tenga al mejor titular individual, y puede salvar a un nominado.')
      : t('Top score among the Veto players wins the Veto and can save a nominee.', 'El mejor puntaje entre los que juegan gana el Veto y puede salvar a un nominado.')
  const rules = [
    hohRule,
    t('The HOH nominates two houseguests.', 'El jefe de la casa nomina a dos equipos.'),
    vetoRule,
    `${t('The house votes to evict.', 'La casa vota a quién expulsar.')} ${bbTieBreakRule(summary.config.evictionTieBreakMode, es)}`,
    t(
      `Evicted managers lose their team and their players go to waivers. Pending trades are cancelled. The jury starts ${juryWords}.`,
      `Los expulsados pierden su equipo y sus jugadores pasan a agentes libres. Se cancelan los intercambios pendientes. El jurado empieza ${juryWords}.`,
    ),
  ]

  const nominate = summary.myStatus === 'HOH' && cycle?.phase === 'NOMINATION_OPEN'
  const ballot = summary.ballot
  const openBallot = ballot?.canVote && !ballot.closed && !ballot.hasVoted ? onOpenBallot : undefined
  const voteLabel = es ? 'Emitir tu voto' : 'Cast your vote'

  return (
    <SpecialtyShell format="bigbrother" testId="bb-specialty-home">
      <div className={bb.desktopOnly}>
        <SpecialtyHero
          format="bigbrother"
          bannerSrc={asset('banner.svg')}
          emblemSrc={asset('emblem.svg')}
          emblemAlt="Big Brother league crest"
          chips={[
            summary.config.sport.toUpperCase(),
            ...(home?.season ? [String(home.season)] : []),
            'Big Brother',
            t(`${total} houseguests · ${remaining} in the house`, `${total} equipos · ${remaining} en la casa`),
            ...(home?.doubleEviction && !finale ? [t('Double eviction week', 'Semana de doble expulsión')] : []),
          ]}
          title={title}
          headline={headline}
          blurb={t('Redraft fantasy with a house twist: fantasy points win HOH and the Veto, the house votes someone out, and the jury picks the champion.', 'Fantasy redraft con las reglas de la casa: los puntos deciden el jefe y el Veto, la casa vota a quién expulsar y el jurado elige al campeón.')}
          actions={[
            ...(finale && !winnerId ? [{ label: t('Finale vote', 'Voto de la final'), href: juryHref, primary: true }] : []),
            ...(openBallot && !finale ? [{ label: voteLabel, onClick: openBallot, primary: true }] : []),
            { label: es ? 'Ver participantes' : 'View houseguests', href: '#bb-houseguests', primary: (!finale || Boolean(winnerId)) && !openBallot },
            ...(home?.lastEviction ? [{ label: es ? 'Noche de expulsión' : 'Eviction night', href: '#bb-eviction' }] : []),
          ]}
          clock={clock ? <SpecialtyCountdown label={clock.label} target={clock.at} caption={clock.caption} fallback={clock.fallback} /> : undefined}
        />
      </div>

      {yourMove}
      {/* The phone keeps its own full-screen picker below; on a computer the Head of Household had none (2026-12-31). */}
      {nominate && cycle ? (
        <div className={bb.desktopOnly}>
          <SpecialtyCard label={t('Your move', 'Te toca a ti')} testId="bb-your-move-nominate" borderColor="rgba(242,201,76,.5)">
            <strong style={{ fontSize: 18 }}>{t('Name two nominees', 'Nomina a dos equipos')}</strong>
            <NominationPicker
              leagueId={leagueId}
              cycleId={cycle.id}
              candidates={(summary.eligibility?.canBeNominated ?? []).filter((id) => id !== summary.myRosterId)}
              nameOf={nameOf}
              avatarOf={(id) => avatarOf.get(id) ?? null}
              onLocked={onChanged}
              wide
            />
          </SpecialtyCard>
        </div>
      ) : null}

      <div className={bb.desktopOnly}>
        <SpecialtyGrid
          main={
            <>
              {finale ? (
                <SpecialtyCard label={winnerId ? t('The winner', 'El ganador') : t(`Final ${finalists.length}`, `Los ${finalists.length} finalistas`)} testId="bb-finalists">
                  <div className={bb.noms}>
                    {finalists.filter((h) => !winnerId || h.rosterId === winnerId).map((h) => (
                      <div key={h.rosterId} className={bb.nom}>
                        <Avatar id={h.rosterId} name={h.displayName} url={h.avatarUrl} size={64} className={`${bb.ring} ${bb.ringGold}`} />
                        <span className={bb.spotName}>{h.displayName}</span>
                        <SpecialtyTag tone="gold">{winnerId ? t('League champion', 'Campeón de la liga') : t('Finalist', 'Finalista')}</SpecialtyTag>
                      </div>
                    ))}
                  </div>
                  {winnerId ? null : <a className={`${sp.btn} ${sp.btnP}`} href={juryHref}>{t('Finale vote', 'Voto de la final')}</a>}
                </SpecialtyCard>
              ) : (
              <>
              <SpecialtyCard label={t('This round in the house', 'Esta ronda en la casa')} testId="bb-phase-tracker">
                <ol className={bb.ph} aria-label={t('Round steps', 'Pasos de la ronda')}>
                  {steps.map((label, i) => (
                    <li key={label} className={i < step ? bb.done : i === step ? bb.on : undefined} aria-current={i === step ? 'step' : undefined}>
                      <i aria-hidden>{i < step ? '✓' : i + 1}</i>
                      <span>
                        {label}
                        {i < step ? <span className="sr-only"> ({t('done', 'hecho')})</span> : null}
                      </span>
                    </li>
                  ))}
                </ol>
              </SpecialtyCard>

              <div className={bb.spots}>
                <div className={bb.spot} style={{ borderColor: 'rgba(242,201,76,.4)' }} data-testid="bb-spot-hoh">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className={bb.spotIcon} src={asset('icon-hoh.svg')} alt="" aria-hidden />
                  <span className={sp.lbl} style={{ color: 'var(--sp-gold, #f2c94c)' }}>{t('Head of Household', 'Jefe de la casa')}</span>
                  {cycle?.hohRosterId ? (
                    <>
                      <Avatar id={cycle.hohRosterId} name={nameOf(cycle.hohRosterId)} url={avatarOf.get(cycle.hohRosterId)} size={64} className={`${bb.ring} ${bb.ringGold}`} />
                      <span className={bb.spotName}>{nameOf(cycle.hohRosterId)}</span>
                    </>
                  ) : (
                    <span className={sp.t3}>{t('Not decided yet', 'Sin decidir')}</span>
                  )}
                </div>
                <div className={`${bb.spot} ${bb.spotWide}`} style={{ borderColor: 'rgba(255,94,200,.4)' }} data-testid="bb-spot-block">
                  <span className={sp.lbl} style={{ color: 'var(--sp-pink, #ff9ad8)' }}>{t('On the block', 'Nominados')}</span>
                  {summary.finalNomineeRosterIds.length ? (
                    <div className={bb.noms}>
                      {summary.finalNomineeRosterIds.map((id) => (
                        <div key={id} className={bb.nom}>
                          <Avatar id={id} name={nameOf(id)} url={avatarOf.get(id)} size={64} className={`${bb.ring} ${bb.ringPink}`} />
                          <span className={bb.spotName}>{nameOf(id)}</span>
                          <span className={sp.t3} style={{ fontSize: 12 }}>
                            {cycle?.replacementNomineeRosterId === id ? t('Replacement nominee', 'Nominado de reemplazo') : t('Nominated by HOH', 'Nominado por el jefe')}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className={sp.t3}>{t('No nominees yet', 'Sin nominados')}</span>
                  )}
                  {step === 3 && cycle?.vetoWinnerRosterId ? (
                    <span className={sp.t2} style={{ fontSize: 13 }}>
                      {summary.vetoCanBeUsed === false
                        ? t('Nobody is left to go up instead, so the Veto can’t be used this round.', 'No queda nadie para reemplazar a un nominado, así que el Veto no se puede usar esta ronda.')
                        : t('The Veto holder can save one of them. The HOH would then name a replacement.', 'Quien tiene el Veto puede salvar a uno. El jefe nombraría un reemplazo.')}
                    </span>
                  ) : null}
                </div>
                <div className={bb.spot} style={{ borderColor: 'rgba(127,200,255,.4)' }} data-testid="bb-spot-veto">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className={bb.spotIcon} src={asset('icon-veto.svg')} alt="" aria-hidden />
                  <span className={sp.lbl} style={{ color: 'var(--sp-blue, #9fd0ff)' }}>{t('Veto holder', 'Tiene el Veto')}</span>
                  {cycle?.vetoWinnerRosterId ? (
                    <>
                      <Avatar id={cycle.vetoWinnerRosterId} name={nameOf(cycle.vetoWinnerRosterId)} url={avatarOf.get(cycle.vetoWinnerRosterId)} size={64} className={`${bb.ring} ${bb.ringBlue}`} />
                      <span className={bb.spotName}>{nameOf(cycle.vetoWinnerRosterId)}</span>
                      {cycle.vetoUsed ? <span className={sp.t3} style={{ fontSize: 12 }}>{t('Veto used', 'Veto usado')}</span> : null}
                    </>
                  ) : (
                    <span className={sp.t3}>{t('Not won yet', 'Sin ganador')}</span>
                  )}
                </div>
              </div>
              </>
              )}

              <SpecialtyCard
                id="bb-houseguests"
                label={t('Houseguests', 'Participantes')}
                testId="bb-houseguests"
                aside={<span className={sp.t2} style={{ fontSize: 12.5 }}>{t('Evicted managers lose their team. Their players go to waivers.', 'Los expulsados pierden su equipo. Sus jugadores pasan a agentes libres.')}</span>}
              >
                <ul className={bb.hgGrid}>
                  {wall.map((h) => {
                    const me = h.rosterId === summary.myRosterId
                    const out = h.status === 'ELIMINATED' || h.status === 'JURY'
                    const tag = tagFor(h)
                    const ring =
                      h.status === 'HOH' ? bb.ringGold : h.status === 'NOMINATED' ? bb.ringPink : h.status === 'VETO_WINNER' ? bb.ringBlue : ''
                    return (
                      <li key={h.rosterId} className={`${bb.hg} ${out ? bb.hgOut : ''} ${me ? bb.hgMe : ''}`} data-status={h.status}>
                        <Avatar id={h.rosterId} name={h.displayName} url={h.avatarUrl} size={52} className={`${bb.ring} ${ring} ${bb.grey}`} />
                        <span className={bb.hgName}>{h.displayName}</span>
                        <SpecialtyTag tone={tag.tone}>{tag.label}</SpecialtyTag>
                      </li>
                    )
                  })}
                </ul>
              </SpecialtyCard>
            </>
          }
          railClassName={bb.railWide}
          rail={
            <>
              <SpecialtyCard variant={2} borderColor="rgba(59,130,246,.4)" testId="bb-your-week">
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={asset('icon-hoh.svg')} alt="" aria-hidden style={{ width: 44, height: 44 }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className={sp.lbl} style={{ color: 'var(--sp-blue, #9fd0ff)' }}>{t('Your round', 'Tu ronda')}</span>
                    <strong style={{ fontSize: 16 }}>{mine.title}</strong>
                    <span className={sp.t2} style={{ fontSize: 12.5 }}>{mine.body}</span>
                  </div>
                </div>
              </SpecialtyCard>
              <SpecialtyCard label={t('How a round works', 'Cómo funciona una ronda')}>
                <SpecialtyRules rules={rules} />
              </SpecialtyCard>
              <SpecialtyCard label={t('Latest', 'Lo último')}>
                <SpecialtyFeed items={feed} empty={t('Round 1 hasn’t played out yet.', 'La ronda 1 todavía no se juega.')} />
              </SpecialtyCard>
            </>
          }
        />
      </div>

      {/* ---------- phone ---------- */}
      <div className={`${bb.phoneOnly} ${bb.phone}`} data-testid="bb-phone-home">
        <div className={bb.phoneHead}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={bb.bg} src={asset('banner.svg')} alt="" aria-hidden />
          <div className={bb.veil} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className={bb.key} src={asset(nominate ? 'icon-hoh.svg' : 'emblem.svg')} alt="" aria-hidden />
          <div className={bb.phoneHeadText}>
            <span className={sp.lbl} style={{ color: nominate ? '#f2c94c' : '#9fd0ff' }}>
              {nominate ? t('You’re Head of Household', 'Eres jefe de la casa') : headline}
            </span>
            <h2 className={bb.phoneTitle}>{nominate ? t('Name two nominees', 'Nomina a dos equipos') : title}</h2>
          </div>
        </div>
        {nominate && cycle ? (
          <NominationPicker
            leagueId={leagueId}
            cycleId={cycle.id}
            candidates={(summary.eligibility?.canBeNominated ?? []).filter((id) => id !== summary.myRosterId)}
            nameOf={nameOf}
            avatarOf={(id) => avatarOf.get(id) ?? null}
            onLocked={onChanged}
          />
        ) : (
          <>
            {clock ? <SpecialtyCountdown label={clock.label} target={clock.at} caption={waitsForGames || !clock.at ? clock.caption : undefined} fallback={clock.fallback} /> : null}
            {/* The phone dropped the HOH / block / Veto spots entirely (2026-11-23). One compact card instead. */}
            <dl className={`${sp.card} ${bb.phoneSpots}`} data-testid="bb-phone-spots">
              {finale ? (
                <>
                  <dt>{winnerId ? t('Winner', 'Ganador') : t(`Final ${finalists.length}`, 'Finalistas')}</dt>
                  <dd>{winnerId ? nameOf(winnerId) : finalists.map((h) => h.displayName).join(' · ')}</dd>
                  {winnerId ? null : <dd><a className={`${sp.btn} ${sp.btnP}`} href={juryHref}>{t('Finale vote', 'Voto de la final')}</a></dd>}
                </>
              ) : (
                <>
                  <dt>{t('Head of Household', 'Jefe de la casa')}</dt>
                  <dd>{cycle?.hohRosterId ? nameOf(cycle.hohRosterId) : t('Not decided yet', 'Sin decidir')}</dd>
                  <dt>{t('On the block', 'Nominados')}</dt>
                  <dd>{summary.finalNomineeRosterIds.length ? summary.finalNomineeRosterIds.map(nameOf).join(' · ') : t('No nominees yet', 'Sin nominados')}</dd>
                  <dt>{t('Veto holder', 'Tiene el Veto')}</dt>
                  <dd>{cycle?.vetoWinnerRosterId ? `${nameOf(cycle.vetoWinnerRosterId)}${cycle.vetoUsed ? ` · ${t('used', 'usado')}` : ''}` : t('Not won yet', 'Sin ganador')}</dd>
                </>
              )}
            </dl>
            <div className={sp.card} style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className={sp.lbl} style={{ color: 'var(--sp-blue, #9fd0ff)' }}>{t('Your round', 'Tu ronda')}</span>
              <strong>{mine.title}</strong>
              <span className={sp.t2} style={{ fontSize: 12.5 }}>{mine.body}</span>
            </div>
            {openBallot ? (
              <button type="button" className={`${sp.btn} ${sp.btnP}`} onClick={openBallot}>{voteLabel}</button>
            ) : null}
            <span className={sp.lbl}>{t('Houseguests', 'Participantes')}</span>
            <ul className={bb.hgGrid}>
              {wall.map((h) => {
                const out = h.status === 'ELIMINATED' || h.status === 'JURY'
                const tag = tagFor(h)
                return (
                  <li key={h.rosterId} className={`${bb.hg} ${out ? bb.hgOut : ''}`}>
                    <Avatar id={h.rosterId} name={h.displayName} url={h.avatarUrl} size={40} className={bb.grey} />
                    <span className={bb.hgName}>{h.displayName}</span>
                    <SpecialtyTag tone={tag.tone}>{tag.label}</SpecialtyTag>
                  </li>
                )
              })}
            </ul>
            {/* No "Eviction night" button here: the section itself follows right below (2026-11-23). */}
          </>
        )}
      </div>

      {home?.lastEviction ? <BigBrotherEvictionMoment es={es} eviction={home.lastEviction} nameOf={nameOf} avatarOf={(id) => avatarOf.get(id) ?? null} /> : null}
    </SpecialtyShell>
  )
}

/** HOH picks two nominees from the engine's eligible list. "Lock in X and Y" posts the existing route. */
export function NominationPicker({
  leagueId,
  cycleId,
  candidates,
  nameOf,
  avatarOf,
  onLocked,
  wide = false,
}: {
  leagueId: string
  cycleId: string
  candidates: string[]
  nameOf: (id: string) => string
  avatarOf: (id: string) => string | null
  onLocked?: () => void
  /** On a computer the houseguests sit in columns; on a phone they are one list. */
  wide?: boolean
}) {
  const es = useOptionalLanguage().language === 'es'
  const t = (en: string, spanish: string) => (es ? spanish : en)
  const failed = t('Could not lock nominations', 'No se pudieron guardar las nominaciones')
  const [picked, setPicked] = useState<string[]>([])
  const [state, setState] = useState<'idle' | 'saving' | 'error'>('idle')
  const [error, setError] = useState<string | null>(null)
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= 2 ? p : [...p, id]))
  const lock = async () => {
    if (picked.length !== 2) return
    setState('saving')
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/nominations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cycleId, nominee1RosterId: picked[0], nominee2RosterId: picked[1] }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(!es && typeof data.error === 'string' ? data.error : failed)
        setState('error')
        return
      }
      setState('idle')
      onLocked?.()
    } catch {
      setError(failed)
      setState('error')
    }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} data-testid="bb-nomination-picker">
      <p className={sp.t2} style={{ margin: 0, fontSize: 14 }}>
        {t('Pick two houseguests to put on the block. You can’t nominate yourself or anyone already out.', 'Elige a dos equipos para nominar. No puedes nominarte ni nominar a un expulsado.')}
      </p>
      <ul className={bb.hgGrid} style={{ gridTemplateColumns: wide ? 'repeat(auto-fill, minmax(240px, 1fr))' : '1fr' }}>
        {candidates.map((id) => {
          const on = picked.includes(id)
          return (
            <li key={id}>
              <button
                type="button"
                className={`${sp.row} ${bb.pick}`}
                aria-pressed={on}
                disabled={!on && picked.length >= 2}
                onClick={() => toggle(id)}
              >
                <Avatar id={id} name={nameOf(id)} url={avatarOf(id)} size={40} />
                <span style={{ flex: 1, fontWeight: 600 }}>{nameOf(id)}</span>
                {on ? <SpecialtyTag tone="pink">{t('On the block', 'Nominado')}</SpecialtyTag> : null}
              </button>
            </li>
          )
        })}
      </ul>
      {error ? (
        <p role="alert" style={{ margin: 0, color: 'var(--sp-zone, #ff9a8a)', fontSize: 13 }}>
          {error}
        </p>
      ) : null}
      <div className={bb.lockBar}>
        <button
          type="button"
          className={`${sp.btn} ${sp.btnP}`}
          disabled={picked.length !== 2 || state === 'saving'}
          onClick={() => void lock()}
          data-testid="bb-lock-nominations"
        >
          {state === 'saving'
            ? t('Locking in…', 'Guardando…')
            : picked.length === 2
              ? t(`Lock in ${nameOf(picked[0])} and ${nameOf(picked[1])}`, `Nominar a ${nameOf(picked[0])} y ${nameOf(picked[1])}`)
              : t(`Pick ${2 - picked.length} more`, `Elige ${2 - picked.length} más`)}
        </button>
      </div>
    </div>
  )
}

/**
 * Signature moment: votes stay sealed until "Reveal the vote", then each count runs up one vote at a
 * time (0.65s apart) and the evicted nominee gets the door and EVICTED. Leagues that keep totals
 * private reveal the result only. Reduced motion shows the final state at once.
 */
export function BigBrotherEvictionMoment({
  eviction,
  nameOf,
  avatarOf,
  es = false,
}: {
  eviction: NonNullable<BigBrotherHomeExtras['lastEviction']>
  nameOf: (id: string) => string
  avatarOf: (id: string) => string | null
  es?: boolean
}) {
  const t = (en: string, esText: string) => (es ? esText : en)
  const reduced = usePrefersReducedMotion()
  const ids = eviction.nomineeRosterIds
  const finals = useMemo(() => ids.map((id) => eviction.votesByNominee?.[id] ?? 0), [ids, eviction.votesByNominee])
  const ticks = revealTicks(finals)
  const [tick, setTick] = useState(-1)
  const timers = useRef<number[]>([])
  const clear = () => {
    timers.current.forEach((timer) => window.clearTimeout(timer))
    timers.current = []
  }
  useEffect(() => clear, [])
  const reveal = () => {
    clear()
    if (reduced || !eviction.votesByNominee) {
      setTick(ticks)
      return
    }
    setTick(0)
    for (let i = 1; i <= ticks; i++) timers.current.push(window.setTimeout(() => setTick(i), i * 650))
  }
  const sealed = tick < 0
  const done = tick >= ticks
  const shown = sealed ? null : revealCounts(finals, tick)
  const evictedName = nameOf(eviction.evictedRosterId)
  const stayers = ids.filter((id) => id !== eviction.evictedRosterId)
  const counts = eviction.votesByNominee
  const line = !done
    ? sealed
      ? t('Votes are sealed. Nobody knows the result yet.', 'Los votos están sellados. Nadie sabe el resultado todavía.')
      : t('Counting votes…', 'Contando votos…')
    : es
      ? `${evictedName} sale de la casa${counts && stayers.length ? `, ${counts[eviction.evictedRosterId] ?? 0} votos a ${stayers.map((s) => counts[s] ?? 0).join(' a ')}` : ''}.${stayers.length ? ` ${stayers.map(nameOf).join(' y ')} ${stayers.length > 1 ? 'siguen' : 'sigue'} en la casa.` : ''}`
    : counts && stayers.length
      ? `${evictedName} is evicted, ${counts[eviction.evictedRosterId] ?? 0} votes to ${stayers.map((s) => counts[s] ?? 0).join(' to ')}. ${stayers.map(nameOf).join(' and ')} ${stayers.length > 1 ? 'stay' : 'stays'} in the house.`
      : `${evictedName} is evicted.${stayers.length ? ` ${stayers.map(nameOf).join(' and ')} ${stayers.length > 1 ? 'stay' : 'stays'} in the house.` : ''}`

  return (
    <section
      id="bb-eviction"
      // Eviction night is a staged dark scene in every mode: stayDark resets the shell's light tokens inside it (its
      // title went dark-on-dark in light mode, 2026-11-23).
      className={`${sp.card} ${sp.pad} ${sp.stayDark}`}
      style={{ background: 'radial-gradient(ellipse at 50% 0%, rgba(255,94,200,.12), transparent 60%), #0b0d14', gap: 16 }}
      data-testid="bb-eviction-moment"
      data-state={sealed ? 'sealed' : done ? 'revealed' : 'counting'}
      aria-labelledby="bb-eviction-title"
    >
      <div className={sp.momentHead}>
        <h2 id="bb-eviction-title" className={sp.h1} style={{ fontSize: 22 }}>
          {t('Eviction night · round', 'Noche de expulsión · ronda')} {eviction.week}
        </h2>
        {sealed ? (
          <button type="button" className={`${sp.btn} ${sp.btnP}`} onClick={reveal} data-testid="bb-reveal-vote">
            {t('Reveal the vote', 'Revelar los votos')}
          </button>
        ) : (
          <SpecialtyReplayButton label={t('Replay', 'Repetir')} onReplay={() => { clear(); setTick(-1) }} />
        )}
      </div>
      <span className={sp.lbl}>{sealed ? t('Votes are sealed', 'Votos sellados') : done ? t('Final count', 'Recuento final') : t('Counting votes…', 'Contando votos…')}</span>
      <div className={bb.evictStage}>
        {ids.map((id, i) => {
          const out = done && id === eviction.evictedRosterId
          return (
            <div key={id} className={`${bb.evictCard} ${out ? bb.evictOut : ''}`} data-testid={`bb-nominee-${id}`}>
              <Avatar id={id} name={nameOf(id)} url={avatarOf(id)} size={88} className={`${bb.ring} ${bb.ringPink} ${out ? bb.fade : ''}`} />
              <span className={`${bb.spotName} ${out ? bb.fade : ''}`} style={{ fontSize: 20 }}>{nameOf(id)}</span>
              {eviction.nominatedByRosterId ? (
                <span className={`${sp.t3} ${out ? bb.fade : ''}`} style={{ fontSize: 13 }}>
                  {t('Nominated by', 'Nominado por')} {nameOf(eviction.nominatedByRosterId)}
                </span>
              ) : null}
              {out ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img className={bb.door} src={asset('icon-evict.svg')} alt="" aria-hidden />
                  <span className={bb.evictedWord}>{t('EVICTED', 'EXPULSADO')}</span>
                </>
              ) : null}
              {counts ? (
                <>
                  <span className={`${bb.evictCount} ${out ? bb.fade : ''}`} aria-live="polite">
                    {shown ? shown[i] : '?'}
                  </span>
                  <span className={sp.lbl}>{t('Votes to evict', 'Votos para expulsar')}</span>
                </>
              ) : null}
            </div>
          )
        })}
      </div>
      <p className={bb.result} style={{ color: done ? '#ffd0ec' : '#a3a9c2' }} aria-live="polite">
        {line}
      </p>
      {!counts ? <p className={sp.empty} style={{ textAlign: 'center' }}>{t('This league keeps vote totals private. Only the result is shown.', 'Esta liga no publica el recuento. Solo se muestra el resultado.')}</p> : null}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        {/* The privacy promise is the same every week, so it folds (2026-11-24, the simplify pass); "After the
            eviction" stays open because once the vote is read it says what happened to this manager. */}
        <details className={`${sp.card2} ${sp.fold}`} style={{ flex: '1 1 260px', padding: 16 }} data-testid="bb-privacy">
          <summary className={sp.foldSummary} style={{ margin: 0 }}>
            <span className={sp.lbl}>{t('What’s shown, what stays private', 'Qué se muestra y qué es privado')}</span>
          </summary>
          <ul className={sp.rules} style={{ marginTop: 10 }}>
            <li className={sp.rule}><b>✓</b><span>{es ? `Quién salió${counts ? ' y el recuento' : ''}.` : `Who was evicted${counts ? ' and the vote count' : ''}.`}</span></li>
            <li className={sp.rule}><b>✓</b><span>{t('Who voted is never shown until the season ends.', 'Quién votó a quién no se muestra hasta el final de la temporada.')}</span></li>
            <li className={sp.rule}><b>✓</b><span>{t('AF never reveals sealed ballots in chat or recaps.', 'AF nunca revela votos sellados en el chat ni en los resúmenes.')}</span></li>
          </ul>
        </details>
        <div className={sp.card2} style={{ flex: '1 1 260px', padding: 16, display: 'flex', flexDirection: 'column', gap: 8, borderColor: 'rgba(139,92,246,.35)' }}>
          <span className={sp.lbl} style={{ color: '#c4b5fd' }}>{t('After the eviction', 'Después de la expulsión')}</span>
          <span className={sp.t2} style={{ fontSize: 13 }}>
            {es
              ? done
                ? `${evictedName} ${eviction.juryEnrolled ? 'pasa al jurado' : 'deja la casa'}. Su equipo deja de puntuar y ${eviction.releasedPlayerCount != null ? `sus ${eviction.releasedPlayerCount} jugadores pasan` : 'sus jugadores pasan'} a agentes libres.`
                : 'Los jugadores del equipo expulsado pasan a agentes libres. Sus intercambios pendientes se cancelan.'
              : done
              ? `${evictedName}${eviction.juryEnrolled ? ' joins the jury.' : ' leaves the house.'} Their team stops scoring and ${
                  eviction.releasedPlayerCount != null ? `all ${eviction.releasedPlayerCount} players go` : 'their players go'
                } to waivers.`
              : 'The evicted manager’s players go to waivers. Pending trades with them are cancelled.'}
          </span>
        </div>
      </div>
    </section>
  )
}
