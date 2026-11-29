'use client'

import { useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

/**
 * Commissioner Tools › Member Settings › Add player(s) / Drop player(s), in Sleeper's popup shape (owner, 2026-11-28):
 * search waivers and free agents and add, or pick from the team's roster and drop. Saves one player at a time through
 * /api/commissioner/leagues/:id/roster-moves, so a refusal names the player it was about.
 */

type Pick = { id: string; name: string; position: string | null; team: string | null }

function useTr() {
  const { language } = useOptionalLanguage()
  return (en: string, es: string) => (language === 'es' ? es : en)
}

export function CommissionerRosterMovesEditor({ leagueId, teamId, mode }: { leagueId: string; teamId: string; mode: 'add' | 'drop' }) {
  const tr = useTr()
  const id = encodeURIComponent(leagueId)
  const [pool, setPool] = useState<Pick[] | null | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [notes, setNotes] = useState<Array<{ tone: 'ok' | 'error'; text: string }>>([])
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let live = true
    setPool(undefined)
    const url = mode === 'add' ? `/api/waiver-wire/leagues/${id}/players` : `/api/commissioner/leagues/${id}/roster-moves?teamId=${encodeURIComponent(teamId)}`
    fetch(url, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { players?: Array<Record<string, unknown>> } | null) => {
        if (!live) return
        if (!d) return setPool(null)
        setPool(
          (d.players ?? []).map((p) => ({
            id: String(p.id ?? p.playerId ?? ''),
            name: String(p.name ?? p.playerName ?? p.full_name ?? p.id ?? ''),
            position: typeof p.position === 'string' ? p.position : null,
            team: typeof p.team === 'string' ? p.team : null,
          })).filter((p) => p.id),
        )
      })
      .catch(() => live && setPool(null))
    return () => {
      live = false
    }
  }, [id, teamId, mode, reload])

  const shown = useMemo(() => {
    if (!pool) return []
    const q = query.trim().toLowerCase()
    const list = q ? pool.filter((p) => p.name.toLowerCase().includes(q)) : pool
    return mode === 'add' ? list.slice(0, 25) : list
  }, [pool, query, mode])

  const toggle = (pid: string) => setChosen((cur) => (cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid]))

  const run = async () => {
    if (!chosen.length || busy) return
    setBusy(true)
    const out: Array<{ tone: 'ok' | 'error'; text: string }> = []
    for (const pid of chosen) {
      const name = pool?.find((p) => p.id === pid)?.name ?? pid
      try {
        const res = await fetch(`/api/commissioner/leagues/${id}/roster-moves`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mode === 'add' ? { teamId, addPlayerId: pid } : { teamId, dropPlayerId: pid }),
        })
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        out.push(res.ok
          ? { tone: 'ok', text: mode === 'add' ? tr(`Added ${name}.`, `Se agregó a ${name}.`) : tr(`Dropped ${name}.`, `Se soltó a ${name}.`) }
          : { tone: 'error', text: `${name}: ${body.error ?? tr('Could not save.', 'No se pudo guardar.')}` })
      } catch {
        out.push({ tone: 'error', text: `${name}: ${tr('Could not save.', 'No se pudo guardar.')}` })
      }
    }
    setNotes(out)
    setChosen([])
    setBusy(false)
    setReload((n) => n + 1)
  }

  return (
    <div className="af-cmt-moves" data-testid={`cmt-moves-${mode}`}>
      {mode === 'add' ? (
        <label className="af-cmt-search">
          <Search size={16} aria-hidden />
          <input
            className="af-lsh-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr('Search waivers and free agents', 'Busca en waivers y agentes libres')}
            aria-label={tr('Search waivers and free agents', 'Busca en waivers y agentes libres')}
            data-testid="cmt-moves-search"
          />
        </label>
      ) : (
        <p className="af-lsh-note" style={{ marginTop: 0 }}>
          {tr('A player you drop goes on waivers, like any drop.', 'Un jugador que sueltas pasa a waivers, como cualquier baja.')}
        </p>
      )}
      {pool === undefined ? (
        <p className="af-lsh-note">{tr('Loading players…', 'Cargando jugadores…')}</p>
      ) : pool === null ? (
        <p className="af-lsh-note" data-tone="error">{tr('Could not load players. Try again.', 'No se pudieron cargar los jugadores. Inténtalo de nuevo.')}</p>
      ) : shown.length === 0 ? (
        <p className="af-lsh-note" data-testid="cmt-moves-empty">
          {mode === 'drop' ? tr('This team has nobody on its roster.', 'Este equipo no tiene a nadie en su plantilla.') : tr('No players match.', 'Ningún jugador coincide.')}
        </p>
      ) : (
        <ul className="af-cmt-pool" role="listbox" aria-multiselectable="true">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" role="option" aria-selected={chosen.includes(p.id)} className="af-cmt-pool-row" onClick={() => toggle(p.id)} data-testid={`cmt-moves-player-${p.id}`}>
                <strong>{p.name}</strong>
                <span>{[p.position, p.team].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="af-cmt-moves-foot">
        <button type="button" className="af-lsh-btn" data-variant={mode === 'drop' ? 'danger' : 'primary'} disabled={!chosen.length || busy} onClick={() => void run()} data-testid="cmt-moves-run">
          {busy ? tr('Saving…', 'Guardando…') : mode === 'add' ? tr(`ADD${chosen.length ? ` (${chosen.length})` : ''}`, `AGREGAR${chosen.length ? ` (${chosen.length})` : ''}`) : tr(`DROP${chosen.length ? ` (${chosen.length})` : ''}`, `SOLTAR${chosen.length ? ` (${chosen.length})` : ''}`)}
        </button>
      </div>
      {notes.map((n, i) => (
        <p key={i} className="af-lsh-note" data-tone={n.tone} role="status">{n.text}</p>
      ))}
    </div>
  )
}
