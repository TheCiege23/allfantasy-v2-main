'use client'

import { useState } from 'react'
import { Anchor, ChevronRight, Shield } from 'lucide-react'
import { AppModal } from '@/components/ui/AppModal'
import { PirateHome, type PirateAction } from './PirateHome'
import './pirate-mobile.css'

export function PirateActionLauncher({ leagueId, primary, live, isCommissioner = false }: {
  leagueId: string; primary: PirateAction; live: boolean; isCommissioner?: boolean
}) {
  const [action, setAction] = useState<PirateAction | null>(null)
  const [preview, setPreview] = useState(false)
  const actions: PirateAction[] = primary === 'protections' ? ['protections', 'steal'] : ['steal', 'protections']
  function open(next: PirateAction) {
    setPreview(!live)
    setAction(next)
  }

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
      {action ? <AppModal open onClose={() => setAction(null)} size="lg" className="af-core af-league-transactions af-transaction-dialog af-pirate-dialog"
        title={action === 'protections' ? 'Protect your players' : 'Pirate steals'}
        description={preview ? 'Example league · choices stay in this preview' : undefined}
        footer={live ? <button type="button" className="af-pirate-preview-btn" onClick={() => setPreview(value => !value)}>
          {preview ? 'Back to my league' : 'Open example'}
        </button> : undefined}>
        <PirateHome key={action + ':' + preview} leagueId={leagueId} isCommissioner={live && isCommissioner && !preview} focus={action} preview={preview} />
      </AppModal> : null}
    </>
  )
}
