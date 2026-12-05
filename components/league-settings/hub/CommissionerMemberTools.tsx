'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, ClipboardList, Lock, UserMinus, UserPlus } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { ChimmySeatCard } from './ChimmySeatCard'

/**
 * Commissioner Tools › Member Settings, in Sleeper's layout (owner, 2026-11-28, step 4a): the league's teams on the
 * left, and for the one picked, what a commissioner can do to it — lock its roster, edit its lineup and matchup
 * record, add players, drop players. Each action uses the route that already does it; nothing here is a second
 * writer.
 *
 * - Lock roster: PUT /api/commissioner/leagues/:id/roster-locks (the whole map, read fresh, one team changed).
 * - Edit lineup & record / Add / Drop: `onOpenEditor(panel)`, so the page opens that editor in place.
 */

/** "Team 4" → "T4", "Blitz Brigade" → "BB", "TheCiege24" → "TH": two letters that tell teams apart. */
export function teamInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return (words[0]![0]! + words[1]![0]!).toUpperCase()
  return (words[0] ?? '?').slice(0, 2).toUpperCase()
}

type Team = { id: string; /** Roster.id (LeagueTeam.externalId); the Chimmy card keys on it. */ rosterId: string; name: string; owner: string; avatarUrl: string | null; record: string }

function useTr() {
  const { language } = useOptionalLanguage()
  return (en: string, es: string) => (language === 'es' ? es : en)
}

async function readJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

export function CommissionerMemberTools({ leagueId, onOpenEditor }: { leagueId: string; onOpenEditor: (panel: string) => void }) {
  const tr = useTr()
  const [teams, setTeams] = useState<Team[] | null | undefined>(undefined)
  const [locks, setLocks] = useState<Record<string, boolean>>({})
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const id = encodeURIComponent(leagueId)

  useEffect(() => {
    let live = true
    void Promise.all([
      readJson<{ teams?: Array<Record<string, unknown>> }>(`/api/commissioner/leagues/${id}/division-settings`),
      readJson<{ lockedRosters?: Record<string, boolean> }>(`/api/commissioner/leagues/${id}/roster-locks`),
    ]).then(([t, l]) => {
      if (!live) return
      if (!t) {
        setTeams(null)
        return
      }
      const list = (t.teams ?? []).map((row) => ({
        id: String(row.id),
        rosterId: typeof row.externalId === 'string' && row.externalId ? row.externalId : String(row.id),
        name: String(row.teamName ?? row.ownerName ?? 'Team'),
        owner: String(row.ownerName ?? ''),
        avatarUrl: typeof row.avatarUrl === 'string' ? row.avatarUrl : null,
        record: `${Number(row.wins ?? 0)}-${Number(row.losses ?? 0)}-${Number(row.ties ?? 0)}`,
      }))
      setTeams(list)
      setLocks(l?.lockedRosters ?? {})
      setPicked((cur) => cur ?? list[0]?.id ?? null)
    })
    return () => {
      live = false
    }
  }, [id])

  const team = useMemo(() => teams?.find((t) => t.id === picked) ?? null, [teams, picked])

  const toggleLock = useCallback(async () => {
    if (!team || busy) return
    setBusy(true)
    setNote(null)
    // Read the map fresh and change only this team, so a lock set in another tab is never written back off.
    const fresh = await readJson<{ lockedRosters?: Record<string, boolean> }>(`/api/commissioner/leagues/${id}/roster-locks`)
    const next = { ...(fresh?.lockedRosters ?? locks), [team.id]: !(locks[team.id] === true) }
    if (!next[team.id]) delete next[team.id]
    try {
      const res = await fetch(`/api/commissioner/leagues/${id}/roster-locks`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lockedRosters: next }),
      })
      const body = (await res.json().catch(() => ({}))) as { lockedRosters?: Record<string, boolean>; error?: string }
      if (!res.ok) {
        setNote({ tone: 'error', text: body.error ?? tr('Could not save. Try again.', 'No se pudo guardar. Inténtalo de nuevo.') })
        return
      }
      setLocks(body.lockedRosters ?? next)
      setNote({ tone: 'ok', text: tr('League setting saved', 'Ajuste de la liga guardado') })
    } catch {
      setNote({ tone: 'error', text: tr('Could not save. Try again.', 'No se pudo guardar. Inténtalo de nuevo.') })
    } finally {
      setBusy(false)
    }
  }, [team, busy, id, locks, tr])

  if (teams === undefined) return <p className="af-lsh-note" style={{ padding: '0 18px' }}>{tr('Loading teams…', 'Cargando equipos…')}</p>
  if (teams === null || teams.length === 0) {
    return <p className="af-lsh-empty">{tr('No teams to manage yet.', 'Todavía no hay equipos que administrar.')}</p>
  }

  const locked = team ? locks[team.id] === true : false
  const actions: Array<{ key: string; label: string; sub: string; panel: string; icon: typeof ClipboardList }> = [
    { key: 'lineup', label: tr('Edit Lineups and Matchup Record', 'Editar alineaciones y resultado'), sub: tr('Set any lineup, then rescore the week or adjust its points', 'Pon cualquier alineación y vuelve a puntuar la semana o ajusta sus puntos'), panel: 'commissioner-tools:edit-lineups', icon: ClipboardList },
    { key: 'add', label: tr('Add Player(s)', 'Agregar jugador(es)'), sub: tr('Add players from waivers or free agency', 'Agrega jugadores de agentes libres'), panel: 'commissioner-tools:add-players', icon: UserPlus },
    { key: 'drop', label: tr('Drop Player(s)', 'Soltar jugador(es)'), sub: tr('Drop players without adding another', 'Suelta jugadores sin agregar otro'), panel: 'commissioner-tools:drop-players', icon: UserMinus },
  ]

  return (
    <div className="af-cmt" data-testid="commissioner-member-tools">
      <ul className="af-cmt-teams" role="listbox" aria-label={tr('Teams', 'Equipos')}>
        {teams.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              role="option"
              aria-selected={t.id === picked}
              className="af-cmt-team"
              onClick={() => { setPicked(t.id); setNote(null) }}
              data-testid={`cmt-team-${t.id}`}
            >
              <span className="af-cmt-avatar" aria-hidden>
                {t.avatarUrl ? <img src={t.avatarUrl} alt="" /> : teamInitials(t.name)}
              </span>
              <span className="af-cmt-team-copy">
                <strong>{t.name}</strong>
                <span>
                  {t.record}
                  {locks[t.id] ? <Lock size={11} aria-label={tr('Roster locked', 'Plantilla bloqueada')} style={{ marginLeft: 6 }} /> : null}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {team ? (
        <div className="af-cmt-actions" data-testid="cmt-actions">
          <div className="af-cmt-action" data-testid="cmt-lock">
            <span className="af-cmt-action-copy">
              <strong>{tr('Lock Roster', 'Bloquear plantilla')}</strong>
              <span>{tr('Stop this team adding, dropping or trading', 'Impide que este equipo agregue, suelte o intercambie')}</span>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={locked}
              aria-label={tr(`Lock ${team.name}’s roster`, `Bloquear la plantilla de ${team.name}`)}
              className="af-lsh-switch"
              disabled={busy}
              onClick={() => void toggleLock()}
              data-testid="cmt-lock-switch"
            >
              <span><span /></span>
            </button>
          </div>
          {actions.map((a) => (
            <button key={a.key} type="button" className="af-cmt-action" onClick={() => onOpenEditor(`${a.panel}@${team.id}`)} data-testid={`cmt-${a.key}`}>
              <a.icon size={18} aria-hidden className="af-cmt-action-icon" />
              <span className="af-cmt-action-copy">
                <strong>{a.label}</strong>
                <span>{a.sub}</span>
              </span>
              <ChevronRight size={18} aria-hidden className="af-lsh-nav-chevron" />
            </button>
          ))}
          {note ? <p className="af-lsh-note" data-tone={note.tone} role="status">{note.text}</p> : null}
          <ChimmySeatCard leagueId={leagueId} rosterId={team.rosterId} teamName={team.name} />
        </div>
      ) : null}
    </div>
  )
}

/**
 * Commissioner Tools › Draft › Reset Draft (Sleeper: "Delete Draft (Cannot be undone)"). The route already exists and
 * already demands the words RESET DRAFT; this asks for them in place rather than behind the draft room's menu.
 */
export function ResetDraftAction({ leagueId }: { leagueId: string }) {
  const tr = useTr()
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const ready = typed.trim() === 'RESET DRAFT'

  const run = async () => {
    if (!ready || busy) return
    setBusy(true)
    setNote(null)
    try {
      const res = await fetch('/api/league/settings/reset-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, confirmText: 'RESET DRAFT' }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) setNote({ tone: 'error', text: body.error ?? tr('Could not reset the draft.', 'No se pudo reiniciar el draft.') })
      else {
        setNote({ tone: 'ok', text: tr('The draft was reset. Every pick was cleared.', 'Se reinició el draft. Se borraron todas las selecciones.') })
        setOpen(false)
        setTyped('')
      }
    } catch {
      setNote({ tone: 'error', text: tr('Could not reset the draft.', 'No se pudo reiniciar el draft.') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="af-lsh-card-body" data-testid="cmt-reset-draft" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <span className="af-cmt-action-copy">
          <strong style={{ color: 'var(--lsh-bad)' }}>{tr('Reset Draft (cannot be undone)', 'Reiniciar el draft (no se puede deshacer)')}</strong>
          <span>{tr('Clears every pick for every member so the draft can start over.', 'Borra todas las selecciones de todos para empezar el draft de nuevo.')}</span>
        </span>
        <button type="button" className="af-lsh-btn" data-variant="danger" onClick={() => setOpen((o) => !o)} data-testid="cmt-reset-open">{tr('RESET', 'REINICIAR')}</button>
      </div>
      {open ? (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="af-lsh-input"
            style={{ flex: '1 1 200px' }}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={tr('Type RESET DRAFT to confirm', 'Escribe RESET DRAFT para confirmar')}
            aria-label={tr('Type RESET DRAFT to confirm', 'Escribe RESET DRAFT para confirmar')}
            data-testid="cmt-reset-input"
          />
          <button type="button" className="af-lsh-btn" data-variant="danger" disabled={!ready || busy} onClick={() => void run()} data-testid="cmt-reset-run">
            {busy ? tr('Resetting…', 'Reiniciando…') : tr('Reset the draft', 'Reiniciar el draft')}
          </button>
        </div>
      ) : null}
      {note ? <p className="af-lsh-note" data-tone={note.tone} role="status">{note.text}</p> : null}
    </div>
  )
}
