'use client'

import { useEffect, useState } from 'react'
import { Anchor, ChevronRight, Shield } from 'lucide-react'
import { AppModal } from '@/components/ui/AppModal'
import { takePiratePrompt, type PirateWeekActionLike } from '@/lib/pirate/weekPrompt'
import { PirateHome, type PirateAction } from './PirateHome'
import './pirate-mobile.css'

export function PirateActionLauncher({ leagueId, primary, live, isCommissioner = false }: {
  leagueId: string; primary: PirateAction; live: boolean; isCommissioner?: boolean
}) {
  const [action, setAction] = useState<PirateAction | null>(null)
  const [preview, setPreview] = useState(false)
  // Set only when the pop-up opened by itself: the job's due time, shown under the title.
  const [dueAt, setDueAt] = useState<string | null>(null)
  const actions: PirateAction[] = primary === 'protections' ? ['protections', 'steal'] : ['steal', 'protections']
  function open(next: PirateAction) {
    setPreview(!live)
    setDueAt(null)
    setAction(next)
  }

  // Once a week per job, open the pop-up for what is due (lib/pirate/weekPrompt.ts): protections before the
  // lock, then a claim to rank, choose or answer. Never over another dialog, and never in the example league.
  useEffect(() => {
    if (!live) return
    const controller = new AbortController()
    void fetch(`/api/leagues/${encodeURIComponent(leagueId)}/pirate?view=week`, { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() as Promise<{ action?: PirateWeekActionLike }> : null)
      .then(result => {
        if (controller.signal.aborted || !result?.action || document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')) return
        let storage: Storage | null = null
        try { storage = window.localStorage } catch { storage = null }
        const focus = takePiratePrompt(storage, leagueId, result.action)
        if (!focus) return
        setPreview(false)
        setDueAt(result.action.deadline ?? null)
        setAction(current => current ?? focus)
      })
      .catch(() => {})
    return () => controller.abort()
  }, [leagueId, live])

  return (
    <>
      <nav className="af-pirate-actions" aria-label="Pirate actions">
        {actions.map(item => (
          <button type="button" key={item} onClick={() => open(item)}>
            {item === 'protections' ? <Shield size={18} aria-hidden /> : <Anchor size={18} aria-hidden />}
            <span>{item === 'protections' ? live ? 'Protect players' : 'Preview protections' : live ? 'Pirate steals' : 'Preview a steal'}</span>
            <ChevronRight size={15} aria-hidden />
          </button>
        ))}
      </nav>
      {action ? <AppModal open onClose={() => { setAction(null); setDueAt(null) }} size="lg" className="af-core af-league-transactions af-transaction-dialog af-pirate-dialog"
        title={action === 'protections' ? 'Protect your players' : 'Pirate steals'}
        description={preview ? 'Example league · choices stay in this preview'
          : dueAt ? `Due ${new Date(dueAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : undefined}
        footer={live ? <button type="button" className="af-pirate-preview-btn" onClick={() => { setDueAt(null); setPreview(value => !value) }}>
          {preview ? 'Back to my league' : 'Open example'}
        </button> : undefined}>
        <PirateHome key={action + ':' + preview} leagueId={leagueId} isCommissioner={live && isCommissioner && !preview} focus={action} preview={preview} />
      </AppModal> : null}
    </>
  )
}
