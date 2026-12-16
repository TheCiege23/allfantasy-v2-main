'use client'

/**
 * app/league/[leagueId]/guillotine-tiebreak/page.tsx — the commissioner picks who goes in a tied Guilly chop
 * (lib/guillotine/commissionerTiebreak.ts), and undoes the latest chop (lib/guillotine/chopUndo.ts). The urgent alerts link
 * here; the API refuses anyone but the commissioner.
 */

import { useParams } from 'next/navigation'
import { ChopUndoCard } from '@/components/guillotine/ChopUndoCard'
import { CommissionerTiebreakDesk } from '@/components/guillotine/CommissionerTiebreakDesk'
import { GuillyPage } from '@/components/guillotine/GuillyPage'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'

const COPY = {
  en: {
    back: 'Back to the league',
    title: 'Decide the chop',
    intro: "When your league's tiebreak order leaves a tie to you, pick who goes. The chop happens within a few minutes.",
  },
  es: {
    back: 'Volver a la liga',
    title: 'Decide la eliminación',
    intro: 'Cuando el orden de desempate de tu liga te deja un empate, elige quién cae. La eliminación ocurre en unos minutos.',
  },
}

export default function GuillotineTiebreakPage() {
  const params = useParams<{ leagueId: string }>()
  const { language } = useOptionalLanguage()
  const c = language === 'es' ? COPY.es : COPY.en
  const leagueId = params?.leagueId ?? ''
  return (
    <GuillyPage leagueId={leagueId} backLabel={c.back} title={c.title} intro={c.intro} testId="guilly-tiebreak-page">
      {leagueId ? (
        <>
          <CommissionerTiebreakDesk leagueId={leagueId} />
          <ChopUndoCard leagueId={leagueId} />
        </>
      ) : null}
    </GuillyPage>
  )
}
