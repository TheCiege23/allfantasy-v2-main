'use client'

import { Play } from 'lucide-react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import { Trigger as DialogTrigger } from '@radix-ui/react-dialog'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { getFormatIntroMetadata } from '@/lib/league/format-engine'

export function TournamentEntryIntroModal({ sport }: { sport: string }) {
  const es = useOptionalLanguage().language === 'es'
  const label = es ? 'Ver introducción al torneo' : 'Watch tournament intro'
  const intro = getFormatIntroMetadata({ sport, leagueType: 'tournament' })

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={label} title={label} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2">
          <Play className="h-5 w-5" aria-hidden />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-xl">
        <DialogTitle>{intro.title}</DialogTitle>
        <DialogDescription>{intro.subtitle}</DialogDescription>
        {intro.introVideo ? (
          <video className="aspect-video w-full rounded-xl bg-black" autoPlay muted controls playsInline poster={intro.thumbnail}>
            <source src={intro.introVideo} />
          </video>
        ) : (
          <p className="text-sm">{intro.fallbackCopy}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
