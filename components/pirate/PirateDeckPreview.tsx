'use client'

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { AppModal } from '@/components/ui/AppModal'
import { useMessages } from '@/components/i18n/useMessages'
import { pirateDeckPreviewMessages } from '@/lib/core-app/messages/pirateDeckPreview'
import { PirateHome } from './PirateHome'
import './pirate-mobile.css'

/**
 * "See Pirate Deck", the link under a CONNECTED Pirate league's card (PirateActionLauncher). Only a league hosted on AllFantasy has a live deck
 * (its own tab), so this opens the whole deck on sample data: no request is made and nothing is saved.
 */
export function PirateDeckPreview({ leagueId }: { leagueId: string }) {
  const m = useMessages(pirateDeckPreviewMessages)
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" data-testid="see-pirate-deck" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {m.see} <ChevronRight size={14} aria-hidden />
      </button>
      {open ? (
        <AppModal open onClose={() => setOpen(false)} size="xl" title={m.title} description={<span className="af-pirate-sample">{m.sample}</span>}
          className="af-core af-league-transactions af-transaction-dialog af-pirate-dialog">
          <PirateHome leagueId={leagueId} isCommissioner={false} preview />
        </AppModal>
      ) : null}
    </>
  )
}
