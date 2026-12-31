'use client'

/**
 * [NEW] Private voting UI: ballot, submit/change, lock after deadline, error state. PROMPT 4.
 */

import { useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { BigBrotherSummary } from './types'
import { useUserTimezone } from '@/hooks/useUserTimezone'

interface BigBrotherVotingBallotProps {
  leagueId: string
  summary: BigBrotherSummary
  onVoted?: () => void
}

export function BigBrotherVotingBallot({ leagueId, summary, onVoted }: BigBrotherVotingBallotProps) {
  const { formatInTimezone } = useUserTimezone()
  const es = useOptionalLanguage().language === 'es'
  const [targetId, setTargetId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)

  const ballot = summary.ballot
  const cycle = summary.cycle
  const names = summary.rosterDisplayNames ?? {}
  const nominees = summary.finalNomineeRosterIds

  const handleSubmit = async () => {
    if (!targetId || !cycle?.id) return
    setSubmitting(true)
    setError(null)
    setSuccess(false)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/big-brother/vote`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cycleId: cycle.id, targetRosterId: targetId }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(es ? 'No se pudo registrar tu voto. Inténtalo de nuevo.' : (data as { error?: string }).error ?? 'Vote failed')
        return
      }
      setSuccess(true)
      onVoted?.()
    } catch {
      setError(es ? 'No se pudo registrar tu voto. Inténtalo de nuevo.' : 'Vote failed')
    } finally {
      setSubmitting(false)
    }
  }

  if (!ballot) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4 text-sm text-[var(--muted)]">
        {es ? 'Esta ronda aún no hay votación.' : 'No vote is open this round.'}
      </div>
    )
  }

  if (ballot.closed) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
        <h3 className="text-sm font-medium text-[var(--text)]">{es ? 'Votación cerrada' : 'Voting closed'}</h3>
        <p className="mt-1 text-sm text-[var(--muted)]">{es ? 'Los resultados se anunciarán en el chat de la liga.' : 'Eviction results will be announced in league chat.'}</p>
      </div>
    )
  }

  if (!ballot.canVote) {
    // Why there is no ballot (2026-11-23): before the vote opens a safe player was told "Not eligible to vote".
    const status = summary.myStatus
    const voteOpen = summary.cycle?.phase === 'VOTING_OPEN'
    const [title, body] = !voteOpen
      ? (es ? ['Aún no puedes votar', 'La votación se abre después de la ceremonia de veto.'] : ['No vote yet this round', 'The eviction vote opens after the Veto meeting.'])
      : status === 'NOMINATED'
        ? (es ? ['Estás entre los nominados', 'Los nominados no votan. La casa decide.'] : ['You’re on the block', 'Nominees don’t vote. The house decides.'])
        : status === 'HOH'
          ? (es ? ['Esta vez no votas', 'El jefe de la casa solo vota para desempatar.'] : ['You don’t vote this time', 'The Head of Household only votes to break a tie.'])
          : status === 'ELIMINATED' || status === 'JURY'
            ? (es ? ['Ya saliste de la casa', 'Los eliminados no votan en las expulsiones.'] : ['You’re out of the house', 'Evicted houseguests don’t vote on evictions.'])
            : (es ? ['Esta ronda no puedes votar', 'Solo votan los participantes que siguen en la casa y no están nominados.'] : ['You can’t vote this round', 'Only houseguests in the house who aren’t nominated vote.'])
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
        <h3 className="text-sm font-medium text-[var(--text)]">{title}</h3>
        <p className="mt-1 text-sm text-[var(--text2)]">{body}</p>
      </div>
    )
  }

  if (nominees.length < 2) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4 text-sm text-[var(--muted)]">
        {es ? 'Consulta quiénes son los nominados después de la ceremonia de veto.' : 'Final nominees not yet set. Check back after the veto ceremony.'}
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-[var(--line)] bg-white/[0.03] p-4">
      <h3 className="text-sm font-medium text-[var(--text)]">{es ? 'Votación de expulsión' : 'Eviction vote'}</h3>
      <p className="mt-1 text-xs text-[var(--muted)]">{es ? 'Elige a quién expulsar. Tu voto es privado y puedes cambiarlo hasta el cierre.' : 'Choose who to evict. Your vote is private and you can change it until the deadline.'}</p>
      {ballot.voteDeadlineAt && (
        <p className="mt-1 text-xs text-[var(--muted)]">{es ? 'Cierre:' : 'Deadline:'} {formatInTimezone(ballot.voteDeadlineAt)}</p>
      )}

      <div className="mt-4 space-y-2">
        {nominees.map((id) => (
          <label key={id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[var(--line)] bg-[var(--chip)] px-3 py-2 hover:bg-[var(--chip)]">
            <input
              type="radio"
              name="eviction-vote"
              checked={targetId === id}
              onChange={() => setTargetId(id)}
              className="h-4 w-4"
            />
            <span className="text-[var(--text)]">{names[id] ?? (es ? 'Un participante' : 'A houseguest')}</span>
          </label>
        ))}
      </div>

      {error && <p role="alert" className="mt-2 text-sm text-[var(--bad)]">{error}</p>}
      {(success || ballot.hasVoted) && <p role="status" className="mt-2 text-sm text-[var(--good)]">{es ? 'Tu voto quedó registrado.' : 'Vote recorded.'}</p>}

      <button
        type="button"
        onClick={handleSubmit}
        disabled={!targetId || submitting}
        className="mt-4 min-h-11 rounded-xl bg-[var(--warn-soft)] px-4 py-2 text-sm font-medium text-[var(--warn)] hover:bg-[var(--warn-soft)] disabled:opacity-50"
      >
        {submitting ? (es ? 'Enviando…' : 'Submitting…') : (es ? 'Enviar voto' : 'Submit vote')}
      </button>
    </div>
  )
}
