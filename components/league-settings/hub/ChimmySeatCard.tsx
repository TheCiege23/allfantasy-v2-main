'use client'

import { useCallback, useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { FORMER_MANAGER_HISTORY_OPTION } from '@/lib/inactive-manager/formerManagerOption'

/**
 * Chimmy Intelligence for one team (step 4c, owner 2026-11-29), under Commissioner Tools › Member Settings:
 * "assign Chimmy Intelligence to a draft manager spot that's open and assign the personality either by dropdown or
 * randomizer … set CI to an orphan or unfilled team … CI will run the team until replaced with a human or
 * personality change … toggle CI sending and receiving trades, making waiver moves, etc."
 *
 * One switch hands the team to Chimmy (its draft picks, lineups, waivers and trades), with a personality picked from
 * the list or at random. Everything is the existing Chimmy autopilot (lib/inactive-manager), through its one route:
 * GET/POST /api/leagues/:id/inactive-managers. Chimmy stops by itself the moment a person takes the team over.
 */

type TradeMode = 'off' | 'answer' | 'answer_and_send'
type Chimmy = { personality: string; label: string; summary: string; trades: TradeMode; counterOffers?: boolean; waivers: boolean; lineups: boolean; learned?: { lineupWeeks: number; waiverClaims: number; completedTrades: number } }
type View = {
  native: boolean
  autopilotEntitled: boolean
  chimmyPersonalities: Array<{ id: string; label: string }>
  keepsRosters?: boolean
  teams: Array<{ rosterId: string; emptySeat?: boolean; formerManager?: boolean; chimmy: Chimmy | null }>
}

const RANDOM = 'random'
/** Redraft has one season to win: Chimmy plays for now. */
const REDRAFT_STYLE = 'win_now'
/** Dynasty, devy and C2C keep their rosters: Chimmy plays the long game. */
const KEEPS_ROSTERS_STYLE = 'dynasty_owner'

function useTr() {
  const { language } = useOptionalLanguage()
  return (en: string, es: string) => (language === 'es' ? es : en)
}

export function ChimmySeatCard({ leagueId, rosterId, teamName }: { leagueId: string; rosterId: string; teamName: string }) {
  const tr = useTr()
  const url = `/api/leagues/${encodeURIComponent(leagueId)}/inactive-managers`
  const [view, setView] = useState<View | null | undefined>(undefined)
  const [choice, setChoice] = useState(RANDOM)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' })
      setView(res.ok ? ((await res.json()) as View) : null)
    } catch {
      setView(null)
    }
  }, [url])

  useEffect(() => {
    setNote(null)
    setChoice(RANDOM)
    void load()
  }, [load, rosterId])

  const send = useCallback(
    async (body: Record<string, unknown>, ok: string) => {
      setBusy(true)
      setNote(null)
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rosterId, ...body }) })
        const out = (await res.json().catch(() => ({}))) as { error?: string }
        if (!res.ok) {
          setNote({ tone: 'error', text: out.error ?? tr('Could not save. Try again.', 'No se pudo guardar. Inténtalo de nuevo.') })
          return
        }
        await load()
        setNote({ tone: 'ok', text: ok })
      } catch {
        setNote({ tone: 'error', text: tr('Could not save. Try again.', 'No se pudo guardar. Inténtalo de nuevo.') })
      } finally {
        setBusy(false)
      }
    },
    [url, rosterId, load, tr],
  )

  if (view === undefined) return null
  // Chimmy runs teams only in leagues AllFantasy runs; the view says so, and a failed read shows nothing.
  if (!view || !view.native) return null
  const team = view.teams.find((t) => t.rosterId === rosterId)
  const chimmy = team?.chimmy ?? null
  const personalities = view.chimmyPersonalities

  return (
    <div className="af-cmt-chimmy" data-testid="cmt-chimmy">
      <div className="af-cmt-action">
        <Bot size={18} aria-hidden className="af-cmt-action-icon" />
        <span className="af-cmt-action-copy">
          <strong>{tr('Chimmy Intelligence', 'Chimmy Intelligence')}</strong>
          <span>
            {chimmy
              ? tr(`Chimmy runs ${teamName} until a person takes it over or you switch it off.`, `Chimmy dirige ${teamName} hasta que una persona lo tome o lo apagues.`)
              : tr('Let Chimmy run this team: draft picks, lineups, roster moves and trades.', 'Deja que Chimmy dirija este equipo: picks del draft, alineaciones, movimientos e intercambios.')}
          </span>
        </span>
        {chimmy ? (
          <button
            type="button"
            role="switch"
            aria-checked
            aria-label={tr(`Take Chimmy off ${teamName}`, `Quitar a Chimmy de ${teamName}`)}
            className="af-lsh-switch"
            disabled={busy}
            onClick={() => void send({ autopilot: null }, tr('Chimmy is off this team.', 'Chimmy ya no dirige este equipo.'))}
            data-testid="cmt-chimmy-switch"
          >
            <span><span /></span>
          </button>
        ) : null}
      </div>

      {!chimmy ? (
        <div className="af-cmt-chimmy-body">
          <label className="af-cmt-chimmy-field">
            <span>{tr('Personality', 'Personalidad')}</span>
            <select className="af-lsh-input" value={choice} onChange={(e) => setChoice(e.target.value)} disabled={busy} data-testid="cmt-chimmy-personality">
              {team?.emptySeat && team.formerManager ? <option value={FORMER_MANAGER_HISTORY_OPTION}>{tr('Play like the last manager', 'Jugar como el mánager anterior')}</option> : null}
              <option value={RANDOM}>{tr('🎲 Random', '🎲 Al azar')}</option>
              {personalities.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>
          <button
            type="button"
            className="af-lsh-btn"
            disabled={busy}
            onClick={() => void send({ autopilot: view.keepsRosters ? KEEPS_ROSTERS_STYLE : REDRAFT_STYLE, personality: choice }, tr('Chimmy is running this team.', 'Chimmy dirige este equipo.'))}
            data-testid="cmt-chimmy-on"
          >
            {tr('Hand this team to Chimmy', 'Darle este equipo a Chimmy')}
          </button>
          {!view.autopilotEntitled ? (
            <p className="af-lsh-note">{tr('Chimmy runs one team for free. AF Pro or AF Supreme lets it run more.', 'Chimmy dirige un equipo gratis. AF Pro o AF Supreme le permiten dirigir más.')}</p>
          ) : null}
        </div>
      ) : (
        <div className="af-cmt-chimmy-body">
          <label className="af-cmt-chimmy-field">
            <span>{tr('Personality', 'Personalidad')}</span>
            <select
              className="af-lsh-input"
              value={chimmy.personality}
              disabled={busy}
              onChange={(e) => void send({ personality: e.target.value }, tr('Personality saved. It shapes Chimmy’s next moves.', 'Personalidad guardada. Define los próximos movimientos de Chimmy.'))}
              data-testid="cmt-chimmy-personality"
            >
              {personalities.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              <option value={RANDOM}>{tr('🎲 Pick a new one at random', '🎲 Elegir otra al azar')}</option>
            </select>
            <small>{chimmy.summary}</small>
            {chimmy.learned ? <small>{tr(
              `Follows the last manager. Lineup weeks: ${chimmy.learned.lineupWeeks} · Waiver claims: ${chimmy.learned.waiverClaims} · Trades: ${chimmy.learned.completedTrades}`,
              `Sigue al mánager anterior. Semanas de alineación: ${chimmy.learned.lineupWeeks} · Reclamos: ${chimmy.learned.waiverClaims} · Intercambios: ${chimmy.learned.completedTrades}`,
            )}</small> : null}
          </label>
          <label className="af-cmt-chimmy-field">
            <span>{tr('Trades', 'Intercambios')}</span>
            <select
              className="af-lsh-input"
              value={chimmy.trades}
              disabled={busy}
              onChange={(e) => void send({ trades: e.target.value }, tr('Trade setting saved.', 'Ajuste de intercambios guardado.'))}
              data-testid="cmt-chimmy-trades"
            >
              <option value="off">{tr('No trades', 'Sin intercambios')}</option>
              <option value="answer">{tr('Answers offers only', 'Solo responde ofertas')}</option>
              <option value="answer_and_send">{tr('Answers and sends offers', 'Responde y envía ofertas')}</option>
            </select>
          </label>
          {chimmy.trades !== 'off' ? (
            <SwitchRow
              label={tr('Counter trade offers', 'Enviar contraofertas')}
              sub={tr('Respond to an incoming offer with a revised deal', 'Responder a una oferta con una propuesta revisada')}
              on={chimmy.counterOffers !== false}
              busy={busy}
              onToggle={() => void send({ actions: { counterOffers: chimmy.counterOffers === false } }, tr('Saved.', 'Guardado.'))}
              testid="cmt-chimmy-counters"
            />
          ) : null}
          <SwitchRow
            label={tr('Roster moves', 'Movimientos de plantilla')}
            sub={tr('Claims and free-agent pickups', 'Reclamos y fichajes de agentes libres')}
            on={chimmy.waivers}
            busy={busy}
            onToggle={() => void send({ actions: { waivers: !chimmy.waivers } }, tr('Saved.', 'Guardado.'))}
            testid="cmt-chimmy-waivers"
          />
          <SwitchRow
            label={tr('Set lineups', 'Poner alineaciones')}
            sub={tr('Starts its best players each week', 'Pone a sus mejores jugadores cada semana')}
            on={chimmy.lineups}
            busy={busy}
            onToggle={() => void send({ actions: { lineups: !chimmy.lineups } }, tr('Saved.', 'Guardado.'))}
            testid="cmt-chimmy-lineups"
          />
        </div>
      )}
      {note ? <p className="af-lsh-note" data-tone={note.tone} role="status">{note.text}</p> : null}
    </div>
  )
}

function SwitchRow({ label, sub, on, busy, onToggle, testid }: { label: string; sub: string; on: boolean; busy: boolean; onToggle: () => void; testid: string }) {
  return (
    <div className="af-cmt-chimmy-switch">
      <span className="af-cmt-action-copy">
        <strong>{label}</strong>
        <span>{sub}</span>
      </span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} className="af-lsh-switch" disabled={busy} onClick={onToggle} data-testid={testid}>
        <span><span /></span>
      </button>
    </div>
  )
}
