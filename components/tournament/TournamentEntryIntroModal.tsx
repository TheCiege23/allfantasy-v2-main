'use client'

import { useState } from 'react'
import { Play } from 'lucide-react'
import IntroVideoModal from '@/components/league/IntroVideoModal'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { getFormatIntroMetadata } from '@/lib/league/format-engine'
import type { LeagueSport } from '@prisma/client'

export function TournamentEntryIntroModal({ sport }: { sport: LeagueSport | string }) {
  const [open, setOpen] = useState(false)
  const es = useOptionalLanguage().language === 'es'
  const title = es ? 'Ver introducción al torneo' : 'Watch tournament intro'
  const meta = getFormatIntroMetadata({ sport, leagueType: 'tournament' })

  return (
    <>
      <button
        type="button"
        aria-label={title}
        title={title}
        onClick={() => setOpen(true)}
        className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-lg text-white/75 hover:bg-white/5 hover:text-white"
      >
        <Play size={18} aria-hidden />
      </button>
      <IntroVideoModal
        data={{ ...meta, title, subtitle: '', shouldAutoOpen: false }}
        open={open}
        onClose={() => setOpen(false)}
        closeLabel={es ? 'Cerrar' : 'Close'}
      />
    </>
  )
}
