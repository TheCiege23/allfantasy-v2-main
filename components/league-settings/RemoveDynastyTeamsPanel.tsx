'use client'

/**
 * League settings › General › Team count › "Remove teams" (dynasty, offseason). The commissioner picks the teams;
 * their players and the picks they hold go into a dispersal draft among the remaining teams, and their own picks
 * that other teams hold stay with those teams (lib/redraft/offseason/dynastyContraction.ts). Nothing shows outside
 * the offseason window.
 */
import { useEffect, useState } from 'react'
import { useLanguage } from '@/components/i18n/LanguageProviderClient'

type Team = { rosterId: string; teamId: string | null; teamName: string; ownerName: string | null; hasManager: boolean; division: number | null }
type State = {
  canChange: boolean
  reason: string | null
  teamCount: number | null
  teams: Team[]
  /** Empty when the league has no divisions. */
  divisionNames: string[]
  pending: { rosterIds: string[]; dispersalDraftId: string | null } | null
}

/** A dynasty league needs at least this many teams (lib/league/teamCountLimits.ts MIN_DYNASTY_TEAMS). */
const MIN_TEAMS = 4

export function RemoveDynastyTeamsPanel({ leagueId, onChanged }: { leagueId: string; onChanged?: () => void }) {
  const { t } = useLanguage()
  const [state, setState] = useState<State | null>(null)
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [draftId, setDraftId] = useState<string | null>(null)
  // Divisions: where the commissioner moved a remaining team (`LeagueTeam.id` → division index).
  const [moves, setMoves] = useState<Record<string, number>>({})

  useEffect(() => {
    let live = true
    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/dynasty-teams`, { cache: 'no-store' })
      .then(async (res) => (res.ok ? ((await res.json()) as State) : null))
      .then((json) => live && setState(json))
      .catch(() => live && setState(null))
    return () => {
      live = false
    }
  }, [leagueId, draftId])

  const room = (id: string) => `/league/${encodeURIComponent(leagueId)}/dispersal-draft/${encodeURIComponent(id)}`

  if (state?.pending?.dispersalDraftId) {
    return (
      <a href={room(state.pending.dispersalDraftId)} className="mt-2 inline-block text-xs font-semibold text-cyan-300 hover:text-cyan-200" data-testid="remove-teams-dispersal-link">
        {t('lsHub.gen.removeTeamsDispersal')}
      </a>
    )
  }
  if (!state?.canChange) return null

  const divisions = state.divisionNames ?? []
  const remaining = state.teams.length - chosen.length
  const tooFew = remaining < MIN_TEAMS
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/dynasty-teams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rosterIds: chosen, ...(Object.keys(moves).length ? { divisionMoves: moves } : {}) }),
      })
      const json = (await res.json().catch(() => ({}))) as { error?: string; dispersalDraftId?: string | null }
      if (!res.ok) {
        setError(json.error ?? t('lsHub.gen.removeTeamsFailed'))
        return
      }
      setChosen([])
      setMoves({})
      setOpen(false)
      setDraftId(json.dispersalDraftId ?? 'done')
      onChanged?.()
    } catch {
      setError(t('lsHub.gen.removeTeamsFailed'))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <button type="button" className="mt-2 text-xs font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => setOpen(true)} data-testid="remove-teams-open">
        {t('lsHub.gen.removeTeams')}
      </button>
    )
  }
  return (
    <div className="mt-3 rounded-lg border border-white/15 bg-white/[0.03] p-3 text-sm" data-testid="remove-teams-panel">
      <p className="text-xs text-white/70">{t('lsHub.gen.removeTeamsHelp')}</p>
      {divisions.length ? <p className="mt-1 text-xs text-white/60">{t('lsHub.gen.removeTeamsDivisions')}</p> : null}
      <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
        {state.teams.map((team) => {
          const on = chosen.includes(team.rosterId)
          return (
            <li key={team.rosterId}>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded px-2 hover:bg-white/5">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => setChosen((cur) => (on ? cur.filter((x) => x !== team.rosterId) : [...cur, team.rosterId]))}
                />
                <span className="min-w-0 flex-1 truncate">{team.teamName}</span>
                <span className="text-xs text-white/50">{team.hasManager ? team.ownerName ?? '' : t('lsHub.gen.removeTeamsOpenSeat')}</span>
              </label>
              {divisions.length && team.teamId && !on ? (
                <select
                  className="mb-1 ml-8 rounded border border-white/20 bg-[#0d1117] px-2 py-1 text-xs"
                  aria-label={`${team.teamName} division`}
                  value={moves[team.teamId] ?? team.division ?? ''}
                  onChange={(e) => {
                    const idx = Number(e.target.value)
                    const id = team.teamId as string
                    setMoves((cur) => {
                      const next = { ...cur }
                      if (idx === team.division) delete next[id]
                      else next[id] = idx
                      return next
                    })
                  }}
                  data-testid="remove-teams-division"
                >
                  {divisions.map((name, i) => <option key={name + i} value={i}>{name}</option>)}
                </select>
              ) : null}
            </li>
          )
        })}
      </ul>
      {error ? <p role="alert" className="mt-2 text-xs text-red-300">{error}</p> : null}
      {tooFew && chosen.length > 0 ? <p className="mt-2 text-xs text-amber-300">{t('lsHub.gen.removeTeamsTooFew')}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="min-h-[44px] rounded-lg border border-white/20 px-3 text-xs font-semibold" onClick={() => { setOpen(false); setChosen([]); setMoves({}); setError(null) }} disabled={busy}>
          {t('lsHub.gen.removeTeamsCancel')}
        </button>
        <button
          type="button"
          className="min-h-[44px] rounded-lg bg-red-500/80 px-3 text-xs font-bold text-white disabled:opacity-50"
          disabled={busy || chosen.length === 0 || tooFew}
          onClick={() => void submit()}
          data-testid="remove-teams-confirm"
        >
          {busy ? t('lsHub.gen.removeTeamsWorking') : t('lsHub.gen.removeTeamsConfirm').replace('{n}', String(chosen.length))}
        </button>
      </div>
    </div>
  )
}
