'use client'

import './league-settings-hub.css'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AutomaticChangesLog } from '@/components/league/AutomaticChangesLog'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { useMessages } from '@/components/i18n/useMessages'
import type { Chore, ChoreGroup, RunsItselfView, Words } from '@/lib/commissioner-hub/runsItself'
import { getIntlLocale } from '@/lib/i18n/constants'
import { defineMessages } from '@/lib/i18n/messages'

/**
 * "What runs itself" (lib/commissioner-hub/runsItself.ts, owner 2026-12-31): what AllFantasy did in this league in the
 * last seven days, and every chore it does with its switch. It replaced three cards of switches and a status panel, and
 * both commissioner screens draw it: the league page's Commissioner tab and /core's Commissioner Hub.
 *
 * Each switch sends the request the server wrote for it, to the endpoint that switch always had.
 */
const messages = defineMessages({
  en: {
    loading: 'Loading…',
    loadFailed: 'Could not load this. Try again.',
    retry: 'Try again',
    nothingDone: 'Nothing this week. What AllFantasy does for you shows up here.',
    showMore: (n: number) => `Show ${n} more`,
    last: (when: string) => `Last: ${when}`,
    options: 'More choices',
    setUp: 'Set it up',
    saveFailed: 'That did not save. Try again.',
    recommend: (n: number) => (n === 1 ? 'Turn on 1 more we recommend' : `Turn on ${n} more we recommend`),
    turningOn: 'Turning on…',
    partial: (done: number, all: number) => `${done} of ${all} turned on. Try again for the rest.`,
    withPlan: (n: number) => (n === 1 ? '1 more with AF Commissioner' : `${n} more with AF Commissioner`),
    seePlan: 'See AF Commissioner',
  },
  es: {
    loading: 'Cargando…',
    loadFailed: 'No se pudo cargar. Inténtalo de nuevo.',
    retry: 'Intentar de nuevo',
    nothingDone: 'Nada esta semana. Aquí verás lo que AllFantasy hace por ti.',
    showMore: (n: number) => `Mostrar ${n} más`,
    last: (when: string) => `Última vez: ${when}`,
    options: 'Más opciones',
    setUp: 'Configurar',
    saveFailed: 'No se guardó. Inténtalo de nuevo.',
    recommend: (n: number) => (n === 1 ? 'Activar 1 más que recomendamos' : `Activar ${n} más que recomendamos`),
    turningOn: 'Activando…',
    partial: (done: number, all: number) => `Se activaron ${done} de ${all}. Inténtalo otra vez con el resto.`,
    withPlan: (n: number) => (n === 1 ? '1 más con AF Commissioner' : `${n} más con AF Commissioner`),
    seePlan: 'Ver AF Commissioner',
  },
})

const GROUPS: ReadonlyArray<readonly [ChoreGroup, Words]> = [
  ['always', { en: 'Always on', es: 'Siempre activo' }],
  ['lineups', { en: 'Lineups', es: 'Alineaciones' }],
  ['trades', { en: 'Trades and fair play', es: 'Intercambios y juego limpio' }],
  ['drafts', { en: 'Drafts', es: 'Drafts' }],
  ['chat', { en: 'League chat', es: 'Chat de la liga' }],
]
const DONE_SHOWN = 4

export type RunsItselfData = {
  /** `undefined` while the first read is out, null when it failed. */
  view: RunsItselfView | null | undefined
  reload: () => Promise<void>
}

/** One read for both halves of the section. `enabled` false reads nothing (a viewer, or a preview with its own data). */
export function useRunsItself(leagueId: string, enabled: boolean, preload?: RunsItselfView): RunsItselfData {
  const [view, setView] = useState<RunsItselfView | null | undefined>(preload)
  const current = useRef(leagueId)
  current.current = leagueId
  const reload = useCallback(async () => {
    try {
      const r = await fetch(`/api/leagues/${encodeURIComponent(leagueId)}/runs-itself`, { cache: 'no-store', credentials: 'same-origin' })
      if (!r.ok) throw new Error(String(r.status))
      const next = (await r.json()) as RunsItselfView
      if (current.current === leagueId) setView(next)
    } catch {
      // A failed re-read after a save keeps what is on screen; a failed first read says so.
      if (current.current === leagueId) setView((was) => was ?? null)
    }
  }, [leagueId])
  useEffect(() => {
    if (!enabled || preload) return
    setView(undefined)
    void reload()
  }, [enabled, preload, reload])
  return { view, reload }
}

function useWords() {
  const { language } = useOptionalLanguage()
  const es = language === 'es'
  return {
    say: (w: Words) => (es ? w.es : w.en),
    day: (iso: string) => new Intl.DateTimeFormat(getIntlLocale(es ? 'es' : 'en'), { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso)),
  }
}

function LoadState({ run }: { run: RunsItselfData }) {
  const m = useMessages(messages)
  if (run.view === undefined) return <p className="af-lsh-empty" role="status">{m.loading}</p>
  return (
    <div className="af-lsh-empty">
      <p style={{ margin: '0 0 10px' }}>{m.loadFailed}</p>
      <button type="button" className="af-lsh-btn" onClick={() => void run.reload()}>{m.retry}</button>
    </div>
  )
}

/** What AllFantasy did in the last seven days, newest first. Every line is counted from a record the work itself wrote. */
export function RunsItselfDone({ leagueId, run }: { leagueId: string; run: RunsItselfData }) {
  const m = useMessages(messages)
  const { say, day } = useWords()
  const [all, setAll] = useState(false)
  if (!run.view) return <LoadState run={run} />
  const { done } = run.view
  const shown = all ? done : done.slice(0, DONE_SHOWN)
  return (
    <div data-testid="runs-itself-done">
      {done.length === 0 ? <p className="af-lsh-empty">{m.nothingDone}</p> : (
        <ul className="af-lsh-done">
          {shown.map((line) => (
            <li key={line.key}>
              <span className="af-lsh-done-mark" aria-hidden>✓</span>
              <span>{say(line.text)}</span>
              {line.at ? <time dateTime={line.at}>{day(line.at)}</time> : null}
            </li>
          ))}
        </ul>
      )}
      {done.length > shown.length ? (
        <div className="af-lsh-done-more">
          <button type="button" className="af-lsh-btn" data-size="sm" data-variant="ghost" onClick={() => setAll(true)}>{m.showMore(done.length - shown.length)}</button>
        </div>
      ) : null}
      {/* The lineup changes one by one, each with its Undo. Draws nothing when there are none. */}
      {run.view.host ? null : <AutomaticChangesLog leagueId={leagueId} className="af-lsh-done-log" onUndone={() => void run.reload()} />}
    </div>
  )
}

async function send(save: NonNullable<Chore['save']>, on: boolean): Promise<{ ok: true } | { ok: false; error: string | null }> {
  try {
    const r = await fetch(save.url, {
      method: save.method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(on ? save.on : save.off),
    })
    if (r.ok) return { ok: true }
    const body = (await r.json().catch(() => null)) as { error?: string } | null
    return { ok: false, error: typeof body?.error === 'string' ? body.error : null }
  } catch {
    return { ok: false, error: null }
  }
}

/** Every chore, grouped, with its switch. */
export function RunsItselfChores({ run, onOptions, onChanged }: {
  run: RunsItselfData
  /** Opens a chore's other choices on this screen; false when it has none here, and the link is followed. */
  onOptions?: (chore: Chore) => boolean
  /** A switch was saved: a page that drew its own copy of the league's settings reads them again. */
  onChanged?: () => void
}) {
  const m = useMessages(messages)
  const { say, day } = useWords()
  const [busy, setBusy] = useState<string | null>(null)
  /** Where a switch is going while its save is out, so it moves under the finger. */
  const [going, setGoing] = useState<boolean>(false)
  const [error, setError] = useState<{ key: string; text: string } | null>(null)
  if (!run.view) return <LoadState run={run} />
  const { chores, recommended } = run.view
  const locked = chores.filter((c) => c.state === 'needs_plan')

  // One save at a time: a message switch sends every message setting back, so two at once would undo each other.
  const flip = async (chore: Chore, on: boolean) => {
    if (!chore.save || busy) return
    setBusy(chore.key)
    setGoing(on)
    setError(null)
    const r = await send(chore.save, on)
    if (!r.ok) setError({ key: chore.key, text: r.error ?? m.saveFailed })
    await run.reload()
    setBusy(null)
    if (r.ok) onChanged?.()
  }

  const turnOnRecommended = async () => {
    if (busy) return
    setBusy('recommended')
    setError(null)
    let done = 0
    for (const key of recommended) {
      const save = chores.find((c) => c.key === key)?.save
      if (save && (await send(save, true)).ok) done++
    }
    if (done < recommended.length) setError({ key: 'recommended', text: m.partial(done, recommended.length) })
    await run.reload()
    setBusy(null)
    if (done) onChanged?.()
  }

  const problem = (key: string) => (error?.key === key ? <p className="af-lsh-chore-error" role="alert">{error.text}</p> : null)

  return (
    <div data-testid="runs-itself-chores" aria-busy={busy != null}>
      {recommended.length > 0 ? (
        <div className="af-lsh-chore-lead">
          <button type="button" className="af-lsh-btn" data-variant="primary" disabled={busy != null} onClick={() => void turnOnRecommended()} data-testid="runs-itself-recommended">
            {busy === 'recommended' ? m.turningOn : m.recommend(recommended.length)}
          </button>
          <p>{recommended.map((key) => chores.find((c) => c.key === key)).flatMap((c) => (c ? [say(c.label)] : [])).join(' · ')}</p>
          {problem('recommended')}
        </div>
      ) : null}
      {GROUPS.map(([group, name]) => {
        const rows = chores.filter((c) => c.group === group && c.state !== 'needs_plan')
        if (rows.length === 0) return null
        return (
          <section key={group} className="af-lsh-chore-group" aria-label={say(name)}>
            <h3>{say(name)}</h3>
            {rows.map((c) => {
              const on = busy === c.key ? going : c.state !== 'off'
              const label = say(c.label)
              return (
                <div key={c.key} className="af-lsh-chore" data-testid={`chore-${c.key}`} data-state={c.state}>
                  <div className="af-lsh-row-copy">
                    <span>{label}</span>
                    <span>{say(c.detail)}{c.lastAt ? ` ${m.last(day(c.lastAt))}.` : ''}</span>
                    {c.options && c.group !== 'always' ? (
                      <a
                        className="af-lsh-chore-options"
                        href={c.options}
                        aria-label={`${label}: ${c.save ? m.options : m.setUp}`}
                        onClick={(e) => { if (onOptions?.(c)) e.preventDefault() }}
                      >
                        {c.save ? m.options : m.setUp}
                      </a>
                    ) : null}
                    {problem(c.key)}
                  </div>
                  {c.save ? (
                    <button type="button" role="switch" aria-checked={on} aria-label={label} className="af-lsh-switch" disabled={busy != null} onClick={() => void flip(c, c.state === 'off')}>
                      <span><span /></span>
                    </button>
                  ) : null}
                </div>
              )
            })}
          </section>
        )
      })}
      {locked.length > 0 ? (
        <section className="af-lsh-chore-group" aria-label={m.withPlan(locked.length)} data-testid="runs-itself-locked">
          <h3>{m.withPlan(locked.length)}</h3>
          <p className="af-lsh-chore-locked">{locked.map((c) => say(c.label)).join(' · ')}</p>
          <a className="af-lsh-btn" href="/commissioner-upgrade">{m.seePlan}</a>
        </section>
      ) : null}
    </div>
  )
}
