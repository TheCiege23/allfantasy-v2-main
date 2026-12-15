'use client'

import Link from 'next/link'
import { ArrowLeft, ArrowDown, ArrowRight } from 'lucide-react'
import { useMessages } from '@/components/i18n/useMessages'
import { defineMessages } from '@/lib/i18n/messages'
import type { ComparisonIntent } from '@/lib/core-app/comparisonMove'
import './comparison-arrival.css'

const copy = defineMessages({
  en: {
    back: 'Back to comparison', origin: 'From your comparison', roster: 'Find on roster',
    missing: 'Couldn’t confirm this player on your current roster.',
    waiver: 'Check availability and waiver rules before making a claim.',
    review: 'Review claim', load: 'Load in builder', resume: 'View builder',
    loading: 'Checking both rosters…', unavailable: 'Couldn’t confirm the players on the current rosters.',
    ready: 'Your selection is in the builder. Review the terms before sending.',
    draft: 'Your existing draft is safe. Finish or clear it before starting another.',
    receive: 'Receive', give: 'Offer', unsent: 'Review in the builder before sending.',
  },
  es: {
    back: 'Volver a la comparación', origin: 'De tu comparación', roster: 'Ver en la plantilla',
    missing: 'No pudimos confirmar que este jugador esté en tu plantilla actual.',
    waiver: 'Antes de presentar un reclamo, revisa la disponibilidad del jugador y las reglas de tu liga.',
    review: 'Revisar reclamo', load: 'Cargar en el editor', resume: 'Ver editor',
    loading: 'Verificando las plantillas…', unavailable: 'No pudimos confirmar los jugadores en las plantillas actuales.',
    ready: 'Tu selección está en el editor. Revisa los términos antes de enviar.',
    draft: 'Tu borrador sigue guardado. Termínalo o bórralo antes de empezar otro.',
    receive: 'Recibir', give: 'Ofrecer', unsent: 'Revisa la propuesta en el editor antes de enviarla.',
  },
})

type Props = { move: ComparisonIntent } & (
  | { mode: 'lineup'; players: { sleeperId: string | null; name: string }[] }
  | { mode: 'waiver'; hosted: boolean }
  | { mode: 'trade'; inBuilder?: boolean; loading: boolean; occupied: boolean; active: boolean
      offer: { receive: { name: string }; give: { name: string } | null } | null
      onLoad: () => void; onView: () => void }
)

export function ComparisonArrival(props: Props) {
  const t = useMessages(copy)
  const { move } = props
  const player = props.mode === 'lineup' && props.players.find(p => p.sleeperId === move.player)
  const other = props.mode === 'lineup' && move.teammate && props.players.find(p => p.sleeperId === move.teammate)
  const trade = props.mode === 'trade' ? props : null
  return <section className="af-from-pair" aria-label={t.origin}>
    <div className="af-from-pair-top">
      <Link href={move.back} prefetch={false}><ArrowLeft size={15} aria-hidden />{t.back}</Link>
      <strong>{player ? player.name : trade?.offer?.receive.name ?? move.name}</strong>
    </div>
    {props.mode === 'lineup' && (player ? <div className="af-from-pair-actions">
      {[player, other].map(p => p && <a key={p.sleeperId} href={'#lineup-player-' + p.sleeperId}>
        {other ? p.name : t.roster}<ArrowDown size={15} aria-hidden /></a>)}
    </div> : <p>{t.missing}</p>)}
    {props.mode === 'waiver' && <>
      <p>{t.waiver}</p>
      {props.hosted && <Link className="af-from-pair-go" prefetch={false}
        href={'/waiver-wire?' + new URLSearchParams({leagueId: move.league, playerId: move.player}).toString()}>
        {t.review}<ArrowRight size={16} aria-hidden /></Link>}
    </>}
    {trade && <>
      <p role="status">{trade.loading ? t.loading : trade.inBuilder ? t.ready : trade.occupied ? t.draft : !trade.offer ? t.unavailable :
        [trade.offer.give && t.give + ' ' + trade.offer.give.name, t.receive + ' ' + trade.offer.receive.name, t.unsent].filter(Boolean).join(' · ')}</p>
      {!trade.loading && (trade.occupied ? (trade.active && <button type="button" onClick={trade.onView}>{t.resume}</button>) :
        trade.offer && <button type="button" className="af-from-pair-go" onClick={trade.onLoad}>{t.load}<ArrowRight size={16} aria-hidden /></button>)}
    </>}
  </section>
}
