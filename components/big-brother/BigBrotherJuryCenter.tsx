'use client'

/**
 * [UPDATED] Jury Center: jury members list, finalist summary cards, inline finale vote ballot.
 */

import { useCallback, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useUserTimezone } from '@/hooks/useUserTimezone'
import type { BigBrotherHomeExtras } from '@/lib/league-specialty/bigBrotherHome'
import type { BigBrotherSummary } from './types'

interface BigBrotherJuryCenterProps {
  leagueId: string
  summary: BigBrotherSummary & { home?: BigBrotherHomeExtras | null }
}

/** "1 Veto win", "2 Veto wins", "nominated 1 time" (it printed "1 Veto wins" and "0x nominated"). */
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const pluralEs = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function BigBrotherJuryCenter({ leagueId, summary }: BigBrotherJuryCenterProps) {
  const es = useOptionalLanguage().language === 'es'
  const t = (en: string, spanish: string) => (es ? spanish : en)
  const { formatInTimezone } = useUserTimezone()
  const closesAt = summary.home?.finaleClosesAt ? formatInTimezone(summary.home.finaleClosesAt) : null
  const winnerId = summary.home?.winnerRosterId ?? null
  const names = summary.rosterDisplayNames ?? {}
  const nameOf = (id: string) => names[id] ?? t('A houseguest', 'Un participante')
  const jury = summary.jury ?? []
  const finalists = summary.finalists ?? []

  const isJuryMember = summary.myRosterId && jury.some((j) => j.rosterId === summary.myRosterId)
  const finaleSize = summary.config?.finaleFormat === 'final_3' ? 3 : 2
  const remainingCount = summary.remainingCount ?? 0
  const finaleReached = remainingCount > 0 && remainingCount <= finaleSize

  const [selectedFinalist, setSelectedFinalist] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [voteResult, setVoteResult] = useState<string | null>(null)
  const [voteError, setVoteError] = useState<string | null>(null)

  const submitFinaleVote = useCallback(async () => {
    if (!selectedFinalist) return
    setSubmitting(true)
    setVoteError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/finale-vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetRosterId: selectedFinalist }),
      })
      const data = await res.json()
      if (res.ok) {
        // The result is published as soon as every juror has voted, so "you can change it" is only true until then.
        setVoteResult(es ? `Tu voto por ${names[selectedFinalist] ?? 'el finalista'} quedó registrado.` : `Your vote for ${names[selectedFinalist] ?? 'the finalist'} is in.`)
      } else {
        setVoteError(es ? 'No se pudo registrar tu voto. Inténtalo de nuevo.' : data.error ?? 'Failed to submit vote')
      }
    } catch {
      setVoteError(es ? 'No se pudo registrar tu voto. Inténtalo de nuevo.' : 'Request failed')
    } finally {
      setSubmitting(false)
    }
  }, [leagueId, selectedFinalist, names, es])

  return (
    <div className="space-y-4">
      {winnerId ? (
        <section className="rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] p-4" data-testid="bb-jury-winner">
          <h3 className="text-base font-bold text-[var(--warn)]">🏆 {t(`${nameOf(winnerId)} won the house`, `${nameOf(winnerId)} ganó la casa`)}</h3>
          <p className="mt-1 text-sm text-[var(--text2)]">{t('The Big Brother winner is the league champion.', 'Quien gana Big Brother es el campeón de la liga.')}</p>
        </section>
      ) : closesAt ? (
        <p className="rounded-xl border border-[var(--line2)] bg-[var(--surface2)] p-4 text-sm text-[var(--text)]" data-testid="bb-jury-deadline">
          <b>{t(`The jury votes until ${closesAt}.`, `El jurado vota hasta ${closesAt}.`)}</b>{' '}
          {t('The winner is published as soon as every juror has voted. A tie goes to the finalist with more season points.', 'El ganador se publica cuando todo el jurado haya votado. Un empate es para el finalista con más puntos de temporada.')}
        </p>
      ) : null}
      {/* Jury members */}
      <div className="rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] p-4">
        <h3 className="flex items-center gap-2 text-sm font-medium text-[var(--accent)]">
          <span className="text-base">&#9878;</span> {t('Jury members', 'Jurado')}
        </h3>
        {jury.length === 0 ? (
          <p className="mt-2 text-sm text-[var(--muted)]">{t('No jury yet. It starts later in the season, as set in your league settings.', 'Aún no hay jurado. Empieza más adelante, según las reglas de tu liga.')}</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {jury.map((j) => (
              <li key={j.rosterId} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--accent-line)] bg-[var(--accent-soft)] px-3 py-1.5">
                <span className="text-[var(--accent)]">{nameOf(j.rosterId)}</span>
                <span className="shrink-0 text-xs text-[var(--muted)]">{t('evicted round', 'expulsado en la ronda')} {j.evictedWeek}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Finalists */}
      {finaleReached && (
        <div className="rounded-xl border border-[var(--line2)] bg-[var(--warn-soft)] p-4">
          <h3 className="flex items-center gap-2 text-sm font-medium text-[var(--warn)]">
            <span className="text-base">&#127942;</span> {t(`Final ${finaleSize}`, `Los ${finaleSize} finalistas`)}
          </h3>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {winnerId ? t('These houseguests made it to the end.', 'Estos participantes llegaron al final.') : t('These houseguests made it to the end. The jury will now decide the winner.', 'Estos participantes llegaron al final. Ahora decide el jurado.')}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {finalists.map((f) => (
              <div
                key={f.rosterId}
                className="rounded-lg border border-[var(--line2)] bg-[var(--warn-soft)] p-3"
              >
                <p className="text-sm font-medium text-[var(--warn)]">{nameOf(f.rosterId)}</p>
                {f.stats && (
                  <p className="mt-1 text-[11px] text-[var(--muted)]">
                    {es
                      ? `${pluralEs(f.stats.hohWins ?? 0, 'vez jefe', 'veces jefe')} · ${pluralEs(f.stats.vetoWins ?? 0, 'Veto', 'Vetos')} · ${pluralEs(f.stats.timesNominated ?? 0, 'nominación', 'nominaciones')}`
                      : `${plural(f.stats.hohWins ?? 0, 'HOH win')} · ${plural(f.stats.vetoWins ?? 0, 'Veto win')} · nominated ${plural(f.stats.timesNominated ?? 0, 'time')}`}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Finale vote ballot — inline for jury members */}
      {isJuryMember && finaleReached && !winnerId && (
        <div className="rounded-xl border border-[var(--accent-line)] bg-[var(--accent-soft)] p-4">
          <h3 className="flex items-center gap-2 text-sm font-medium text-[var(--accent)]">
            <span className="text-base">&#128499;</span> {t('Your finale vote', 'Tu voto de la final')}
          </h3>
          <p className="mt-1 text-xs text-[var(--muted)]">
            {t('As a jury member, you decide who wins. Your vote is private.', 'Como parte del jurado, decides quién gana. Tu voto es privado.')}
          </p>

          {voteResult ? (
            <div className="mt-3 rounded-lg border border-[var(--good)] bg-[var(--good-soft)] px-3 py-2 text-xs text-[var(--good)]">
              {voteResult}
            </div>
          ) : (
            <>
              <div className="mt-3 space-y-2">
                {finalists.map((f) => (
                  <label
                    key={f.rosterId}
                    className={`flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition ${
                      selectedFinalist === f.rosterId
                        ? 'border-[var(--accent-line)] bg-[var(--accent-soft)]'
                        : 'border-[var(--line)] bg-white/[0.02] hover:bg-white/[0.04]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="finale-vote"
                      value={f.rosterId}
                      checked={selectedFinalist === f.rosterId}
                      onChange={() => setSelectedFinalist(f.rosterId)}
                      className="accent-cyan-500"
                    />
                    <span className="text-sm text-[var(--text)]">{nameOf(f.rosterId)}</span>
                  </label>
                ))}
              </div>

              {voteError && (
                <div className="mt-2 rounded-lg border border-[var(--bad)] bg-[var(--bad-soft)] px-3 py-2 text-xs text-[var(--bad)]">
                  {voteError}
                </div>
              )}

              <button
                type="button"
                disabled={!selectedFinalist || submitting}
                onClick={submitFinaleVote}
                className="mt-3 min-h-11 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? t('Submitting...', 'Enviando…') : t('Cast finale vote', 'Enviar voto')}
              </button>
            </>
          )}
        </div>
      )}

      <p className="text-xs text-[var(--muted)]">{t('Ask Chimmy for each finalist’s season story.', 'Pídele a Chimmy la historia de cada finalista.')}</p>
    </div>
  )
}
