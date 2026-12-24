'use client'

import { useEffect, useState } from 'react'
import { Anchor, ChevronRight, Crown, Shield, Trophy } from 'lucide-react'
import { AppModal } from '@/components/ui/AppModal'
import { piratePromptFocus, takePiratePrompt, type PirateWeekActionLike } from '@/lib/pirate/weekPrompt'
import { PirateDeckPreview } from './PirateDeckPreview'
import { PirateHome, type PirateAction } from './PirateHome'
import './pirate-mobile.css'

type Props = {
  leagueId: string
  primary: PirateAction
  live: boolean
  isCommissioner?: boolean
  home?: boolean
  onSelectTab?: (tab: string) => void
  onExampleComplete?: (summary: string) => void
}

type Week = {
  action?: PirateWeekActionLike
  previousChampion?: { season: number; championName: string | null } | null
  /** This season's champion, once the title game has a winner. */
  champion?: { season: number; championName: string | null } | null
}

export function PirateActionLauncher(props: Props) {
  return <Launcher key={props.leagueId + ':' + props.live} {...props} />
}

function Launcher({ leagueId, primary, live, home, onSelectTab, onExampleComplete, isCommissioner = false }: Props) {
  const [deck, setDeck] = useState(false)
  const [action, setAction] = useState<PirateAction | null>(null)
  const [preview, setPreview] = useState(!live)
  const [week, setWeek] = useState<Week | null>(null)
  const [reload, setReload] = useState(0)
  const due = piratePromptFocus(week?.action)
  const deadline = week?.action?.deadline
  const dueText = due && deadline ? new Date(deadline).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }) : null
  const weekly = live && !home
  const first = (live && due) || primary
  const actions: PirateAction[] = first === 'protections' ? ['protections', 'steal'] : ['steal', 'protections']
  function open(next: PirateAction) {
    setPreview(!live)
    setAction(next)
  }

  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    const refresh = () => { setWeek(null); setReload(n => n + 1) }
    window.addEventListener('pirate-protections-updated', refresh)
    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate?view=week`, { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() as Promise<Week> : null)
      .then(result => { if (!controller.signal.aborted) setWeek(result) })
      .catch(() => {})
    return () => {
      controller.abort()
      window.removeEventListener('pirate-protections-updated', refresh)
    }
  }, [leagueId, live, reload])

  // A welcome dialog can still be open on a manager's first visit. Wait until
  // it closes, and never consume a prompt while another dialog owns focus.
  useEffect(() => {
    if (!live || !due || !week?.action || deck) return
    const task = week.action
    const blocked = () => document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')
    function show() {
      let storage: Storage | null = null
      try { storage = window.localStorage } catch { return }
      const focus = takePiratePrompt(storage, leagueId, task)
      if (focus) { setPreview(false); setAction(focus) }
    }
    if (action) {
      if (action === due && !preview) {
        try { takePiratePrompt(window.localStorage, leagueId, task) } catch { /* private browser */ }
      }
      return
    }
    if (!blocked()) { show(); return }
    const observer = new MutationObserver(() => {
      if (blocked()) return
      observer.disconnect()
      show()
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'role'] })
    return () => observer.disconnect()
  }, [leagueId, live, action, preview, due, week, deck])

  function actionLabel(item: PirateAction) {
    if (live && item === due) return week?.action?.label
    if (item === 'protections') return live || onExampleComplete ? 'Protect players' : 'Preview protections'
    return live ? 'Pirate steals' : onExampleComplete ? 'Try a steal' : 'Preview a steal'
  }
  const buttons = (
    <nav className="af-pirate-actions" aria-label="Pirate actions" data-weekly={weekly || undefined}>
      {weekly && due && week?.action && <span className="pr-week-due">
        Week {week.action.week}{dueText && <time dateTime={week.action.deadline ?? undefined}>Deadline {dueText}</time>}
      </span>}
      {actions.map(item => (
        <button type="button" key={item} onClick={() => open(item)} aria-haspopup="dialog" data-due={(weekly && item === due) || undefined}>
          {item === 'protections' ? <Shield size={18} aria-hidden /> : <Anchor size={18} aria-hidden />}
          <span>{actionLabel(item)}</span>
          <ChevronRight size={15} aria-hidden />
        </button>
      ))}
    </nav>
  )
  const champion = week?.previousChampion
  // The season just won comes first: once it has a champion, that is the news, and last season's is in League history.
  const crowned = week?.champion?.championName ? week.champion : null
  return (
    <>
      {home ? <section className="pr-home" aria-label="This week in Pirate League">
        <div className="pr-home-art">
          <div className="pr-home-kicker"><Anchor size={15} aria-hidden />Pirate League · {live ? due ? 'Week ' + week?.action?.week : 'Weekly actions' : 'Next season preview'}</div>
          <h2>{live ? due ? 'Your move' : 'Your Pirate Deck' : 'Win a matchup. Steal a player.'}</h2>
          <p>{!live ? 'Try a sample week. Protect your picks, then take an unprotected player from the team you beat.'
            : dueText ? 'Due ' + dueText : 'Review your protections and weekly claims.'}</p>
          {buttons}
          {!live && <small>Practice only. Your league stays unchanged.</small>}
        </div>
        {!live && <div className="pr-home-links"><PirateDeckPreview leagueId={leagueId} /></div>}
        {live && <div className="pr-home-links">
          {onSelectTab && crowned && <button type="button" data-testid="pirate-champion" onClick={() => onSelectTab?.('standings')}>
            <Crown size={15} aria-hidden /> {crowned.season} Pirate champion · {crowned.championName} · See the bracket
          </button>}
          {onSelectTab && !crowned && champion?.championName && <button type="button" data-testid="previous-pirate-champion" onClick={() => onSelectTab?.('legacy')}>
            <Trophy size={15} aria-hidden /> {champion.season} Pirate champion · {champion.championName} · League history
          </button>}
          <button type="button" onClick={() => onSelectTab ? onSelectTab('pirate') : setDeck(true)}>Open Pirate Deck <ChevronRight size={14} aria-hidden /></button>
        </div>}
      </section> : buttons}
      {deck && <AppModal open onClose={() => setDeck(false)} size="lg" title="Pirate Deck"
        className="af-core af-league-transactions af-transaction-dialog af-pirate-dialog" bodyClassName="pr-dialog-body">
        <PirateHome leagueId={leagueId} isCommissioner={isCommissioner} />
      </AppModal>}
      {action ? <AppModal open onClose={() => setAction(null)} size="lg"
        className="af-core af-league-transactions af-transaction-dialog af-pirate-dialog" bodyClassName="pr-dialog-body"
        title={action === 'protections' ? 'Protect your players' : 'Pirate steals'}
        description={preview ? 'NFL example · Your real roster stays unchanged'
          : due === action && dueText ? 'Due ' + dueText : undefined}
        footer={live ? <button type="button" className="af-pirate-preview-btn" onClick={() => setPreview(value => !value)}>
          {preview ? 'Back to my league' : 'Open example'}
        </button> : undefined}>
        <PirateHome key={action + ':' + preview} leagueId={leagueId} isCommissioner={live && isCommissioner && !preview} focus={action}
          preview={preview} onPreviewStep={setAction} onPreviewDone={summary => { setAction(null); if (!live) onExampleComplete?.(summary) }} />
      </AppModal> : null}
    </>
  )
}
