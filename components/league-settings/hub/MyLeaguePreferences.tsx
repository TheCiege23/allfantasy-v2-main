'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { YOUTUBE_STATIONS } from '@/lib/draft-music/youtube'
import { draftMusicPrefKey, readDraftMusicPref, writeDraftMusicPref, type DraftMusicPref } from '@/lib/draft-room/draftPlaylist'
import { useEntitlement } from '@/hooks/useEntitlement'
import { SubscriptionGateBadge } from '@/components/subscription/SubscriptionGateBadge'
import { AutoSwitchOwnerCard } from '@/components/league/AutoSwitchOwnerCard'

/**
 * My Settings' own choices for one league (owner, 2026-11-28): things only AllFantasy has, set by each manager for
 * themselves. Each reuses the store that already drives the feature — nothing here is a second copy of a setting.
 */

function useTr() {
  const { language } = useOptionalLanguage()
  return (en: string, es: string) => (language === 'es' ? es : en)
}

/**
 * Draft room music, for this manager. The commissioner's playlist plays by default; a manager can turn draft music
 * off or play their own station instead. Kept on this device, like the room's Stop (lib/draft-room/draftPlaylist.ts):
 * music is one listener per device.
 */
export function MyDraftMusicPanel({ leagueId }: { leagueId: string }) {
  const tr = useTr()
  const [pref, setPref] = useState<DraftMusicPref | null>(null)
  const [commishLabel, setCommishLabel] = useState<string | null | undefined>(undefined)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    try {
      setPref(readDraftMusicPref(window.localStorage.getItem(draftMusicPrefKey(leagueId))))
    } catch {
      setPref({ mode: 'commish' })
    }
    const ac = new AbortController()
    fetch(`/api/leagues/${encodeURIComponent(leagueId)}/draft/playlist`, { cache: 'no-store', signal: ac.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { playlist?: { label?: string } | null } | null) => {
        if (!ac.signal.aborted) setCommishLabel(d ? d.playlist?.label ?? null : null)
      })
      .catch(() => {})
    return () => ac.abort()
  }, [leagueId])

  const value = !pref ? '' : pref.mode === 'station' ? `station:${pref.stationId}` : pref.mode
  const choose = (raw: string) => {
    const next = readDraftMusicPref(raw === 'commish' ? null : raw)
    setPref(next)
    setSaved(false)
    try {
      const stored = writeDraftMusicPref(next)
      if (stored == null) window.localStorage.removeItem(draftMusicPrefKey(leagueId))
      else window.localStorage.setItem(draftMusicPrefKey(leagueId), stored)
      setSaved(true)
    } catch {
      /* storage blocked: the choice holds for this visit only */
    }
  }

  const commishOption = commishLabel
    ? tr(`Commissioner’s: ${commishLabel}`, `Del comisionado: ${commishLabel}`)
    : tr('Commissioner’s (none set yet)', 'Del comisionado (aún no hay)')

  return (
    <div className="af-lsh-card-flush" data-testid="my-draft-music">
      <div className="af-lsh-row" style={{ borderBottom: 0, paddingBottom: 0 }}>
        <div className="af-lsh-row-copy">
          <span>{tr('Music in the draft room', 'Música en la sala del draft')}</span>
          <span>{tr('Only you hear it, on this device. You can still change it in the room.', 'Solo tú la escuchas, en este dispositivo. Puedes cambiarla en la sala.')}</span>
        </div>
      </div>
      {/* Its own full-width line: beside the copy, a station name was cut to "Commissioner" on a phone. */}
      <div style={{ padding: '10px 18px 16px' }}>
        <select
          className="af-lsh-input"
          style={{ width: '100%', fontSize: 15 }}
          aria-label={tr('Music in the draft room', 'Música en la sala del draft')}
          value={value}
          disabled={!pref}
          onChange={(e) => choose(e.target.value)}
          data-testid="my-draft-music-select"
        >
          <option value="commish">{commishOption}</option>
          <option value="off">{tr('No music', 'Sin música')}</option>
          <optgroup label={tr('Play my own', 'Poner la mía')}>
            {YOUTUBE_STATIONS.map((s) => (
              <option key={s.id} value={`station:${s.id}`}>{s.label}</option>
            ))}
          </optgroup>
        </select>
      </div>
      {saved ? <p className="af-lsh-note" data-tone="ok" role="status" style={{ padding: '0 18px' }}>{tr('Saved on this device.', 'Guardado en este dispositivo.')}</p> : null}
    </div>
  )
}

type AutoCoachRow = { enabled: boolean; leagueOn: boolean; accountOn: boolean; autoLineups: boolean }

export function CommissionerLineupPolicy({ leagueId }: { leagueId: string }) {
  const tr = useTr()
  const url = '/api/leagues/' + encodeURIComponent(leagueId) + '/autocoach-settings'
  const [allowed, setAllowed] = useState<boolean>()
  const [busy, setBusy] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    fetch(url, { cache: 'no-store', signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw Error()
        const data = await res.json()
        if (typeof data.autoCoachEnabled !== 'boolean') throw Error()
        if (!controller.signal.aborted) {
          setAllowed(data.autoCoachEnabled)
          setHidden(Boolean(data.autoLineups))
        }
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [url, retry])

  async function save() {
    if (busy || allowed === undefined) return
    setBusy(true)
    setFailed(false)
    try {
      const res = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoCoachEnabled: !allowed }),
      })
      if (!res.ok || (await res.json()).autoCoachEnabled !== !allowed) throw Error()
      setAllowed(!allowed)
      window.dispatchEvent(new CustomEvent('af-lineup-policy', { detail: leagueId }))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (hidden) return null
  const title = tr('Allow Chimmy Auto Start/Sit', 'Permitir titular/suplente automático de Chimmy')
  return (
    <div className="af-lsh-row">
      <div className="af-lsh-row-copy">
        <span>{title}</span>
        <span>{tr('Pro and Supreme managers choose whether to use Chimmy. Turning this off pauses swaps and keeps their preferences.', 'Los usuarios Pro y Supreme eligen si usan Chimmy. Desactivarlo pausa los cambios y conserva sus preferencias.')}</span>
        {failed ? <span role="alert">{allowed === undefined
          ? tr('Could not load this setting.', 'No se pudo cargar.')
          : tr('Save unconfirmed. Check the setting again.', 'No se confirmó el cambio. Vuelve a comprobarlo.')}
          {' '}<button type="button" onClick={() => { setAllowed(undefined); setRetry(n => n + 1) }}>{tr('Reload', 'Recargar')}</button>
        </span> : <span role="status">{busy ? tr('Saving…', 'Guardando…') : allowed === undefined ? tr('Loading…', 'Cargando…') : allowed ? tr('Allowed', 'Permitido') : tr('Off for this league', 'Desactivado en esta liga')}</span>}
      </div>
      <button type="button" role="switch" className="af-lsh-switch" aria-label={title}
        aria-checked={allowed === true} disabled={busy || allowed === undefined || failed} onClick={() => void save()}>
        <span><span /></span>
      </button>
    </div>
  )
}

/**
 * Automatic lineup help, for this manager's team: Chimmy Auto Start/Sit (AutoCoach, AF Pro) for this league, and the
 * commissioner's injured-starter swaps when they are on for this team (the manager may turn those off).
 * Saves through the same routes as the Team tab (`/api/user/autocoach`, `/api/leagues/:id/auto-switch-injured`).
 */
export function MyLineupHelpPanel({ leagueId, autoLineups = false }: { leagueId: string; autoLineups?: boolean }) {
  const tr = useTr()
  const ent = useEntitlement('pro_autocoach')
  const hasPro = ent.hasAccess('pro_autocoach')
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const reload = (event: Event) => {
      if ((event as CustomEvent).detail === leagueId) setRefresh(n => n + 1)
    }
    window.addEventListener('af-lineup-policy', reload)
    return () => window.removeEventListener('af-lineup-policy', reload)
  }, [leagueId])
  const [row, setRow] = useState<AutoCoachRow | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    if (autoLineups) return
    setRow(undefined)
    fetch('/api/user/autocoach?leagueId=' + encodeURIComponent(leagueId), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { policy?: { leagueOn: boolean; aiSwapOn: boolean; autoLineups: boolean }; globalEnabled?: boolean; settings?: Array<{ leagueId: string; enabled: boolean }> } | null) => {
        if (!live) return
        const mine = j?.settings?.find((s) => s.leagueId === leagueId)
        setRow(j?.policy ? {
          enabled: Boolean(mine?.enabled), leagueOn: j.policy.leagueOn,
          accountOn: j.globalEnabled !== false && j.policy.aiSwapOn, autoLineups: j.policy.autoLineups,
        } : null)
      })
      .catch(() => live && setRow(null))
    return () => {
      live = false
    }
  }, [leagueId, autoLineups, refresh])

  const toggle = async () => {
    if (!row || busy) return
    const next = !row.enabled
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/user/autocoach', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, enabled: next }),
      })
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string }
        setError(typeof j.error === 'string' ? j.error : tr('Could not update AutoCoach.', 'No se pudo actualizar AutoCoach.'))
        return
      }
      const saved = await res.json()
      if (saved.enabled !== next) throw Error()
      setRow(current => current ? { ...current, enabled: saved.enabled } : current)
    } catch {
      setError(tr('Could not update AutoCoach.', 'No se pudo actualizar AutoCoach.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="af-lsh-card-flush" data-testid="my-lineup-help">
      {autoLineups || row?.autoLineups ? (
        <p className="af-lsh-note" style={{ padding: '0 18px' }}>{tr('Lineups set themselves in this league.', 'En esta liga las alineaciones se ponen solas.')}</p>
      ) : (
        <div className="af-lsh-row">
          <div className="af-lsh-row-copy">
            <span>
              {tr('Chimmy Auto Start/Sit', 'Chimmy titular/suplente automático')} {!hasPro && !ent.loading ? <SubscriptionGateBadge featureId="pro_autocoach" /> : null}
            </span>
            <span>
              {busy ? <span role="status">{tr('Saving…', 'Guardando…')}</span>
                : row === null ? <button type="button" onClick={() => setRefresh(n => n + 1)}>{tr('Could not load. Retry', 'No se pudo cargar. Reintentar')}</button>
                : row?.leagueOn === false
                ? tr('Turned off for this league by your commissioner.', 'Tu comisionado lo desactivó en esta liga.')
                : row && hasPro && !row.accountOn
                  ? <a href="/settings?tab=preferences">{tr('Paused. Review Chimmy Auto Start/Sit in account preferences.', 'En pausa. Revisa los cambios automáticos de Chimmy en las preferencias de tu cuenta.')}</a>
                : tr('Before lock, swaps a starter who is out, inactive or on IR for your best healthy option.', 'Antes del cierre, cambia a un titular que está fuera, inactivo o en IR por tu mejor opción sana.')}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(hasPro && row?.enabled && row.leagueOn && row.accountOn)}
            aria-label={tr('Chimmy Auto Start/Sit', 'Chimmy titular/suplente automático')}
            className="af-lsh-switch"
            disabled={!row || busy || !hasPro || !row.leagueOn || !row.accountOn}
            onClick={() => void toggle()}
            data-testid="my-autocoach-switch"
          >
            <span><span /></span>
          </button>
        </div>
      )}
      {error ? <p className="af-lsh-note" data-tone="error" role="alert" style={{ padding: '0 18px' }}>{error}</p> : null}
      {/* Renders only while the commissioner has injured-starter swaps on for this team. */}
      <div style={{ padding: '8px 18px 14px' }}>
        <AutoSwitchOwnerCard leagueId={leagueId} />
      </div>
    </div>
  )
}
