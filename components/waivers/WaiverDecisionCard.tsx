'use client'

import { useEffect, useRef, useState } from 'react'
import type { WaiverReview } from '@/lib/decision-os/waiver/claimReview'
import './waiver-review.css'

const spanishReviewMessage: Record<string, string> = {
  'Check your league settings before making a move.': 'Revisa las reglas de la liga antes de continuar.',
  'Check the minimum bid and remaining FAAB.': 'Revisa la puja mínima y el FAAB restante.',
  'A player in this move is locked.': 'Un jugador está bloqueado.',
  'The proposed drop is protected.': 'No puedes dar de baja a este jugador.',
  'Choose an eligible drop to make roster space.': 'Elige un jugador que puedas dar de baja para hacer espacio.',
  'The drop limit has been reached.': 'Se alcanzó el límite de bajas.',
  'Waiver claims are closed right now.': 'El plazo de solicitudes está cerrado.',
  'The claim limit has been reached.': 'Se alcanzó el límite de solicitudes.',
  'Waiver moves are locked right now.': 'Los reclamos están bloqueados.',
  'Resolve your roster restrictions first.': 'Resuelve primero las restricciones de plantilla.',
  'Eligibility could not be confirmed. Check the waiver wire.': 'No se pudo verificar la elegibilidad. Revisa los reclamos.',
  'Watch this player. Hold your claim.': 'Sigue a este jugador. Espera antes de solicitarlo.',
  'Pending claims could not be verified.': 'No se pudieron verificar las solicitudes pendientes.',
  'You already have a pending claim for this player.': 'Ya tienes una solicitud pendiente para este jugador.',
  'A reliable bid or remaining FAAB is unavailable.': 'Faltan datos de la puja o del saldo de FAAB.',
  'The suggested bid exceeds your balance.': 'La puja sugerida supera tu saldo.',
  'Check your roster limit before choosing a drop.': 'Revisa el límite de tu plantilla antes de elegir una baja.',
  'Your roster is over the limit.': 'Tu plantilla supera el límite.',
  'Your roster is full. Choose an eligible bench player to drop.': 'Tu plantilla está llena. Elige a un suplente que puedas dar de baja.',
  'Verify availability, pending claims and eligibility on your league platform. Submit there.': 'Verifica la disponibilidad, las solicitudes pendientes y las reglas en la plataforma de tu liga. Envía la solicitud allí.',
  'The player could not be matched to the waiver wire.': 'No se pudo identificar al jugador en la lista de agentes libres.',
  'Another pending claim uses this drop.': 'Ya hay otra solicitud pendiente con esta baja.',
  'Review before confirming. This move may process immediately.': 'Revisa antes de confirmar. El movimiento podría procesarse de inmediato.',
  'Review before confirming. Nothing has been submitted.': 'Revisa antes de confirmar. Todavía no se ha enviado nada.',
}

type Props = { leagueId: string; rosterId?: string | null; es: boolean }

export function WaiverReviewDetails({ review: r, es }: { review: WaiverReview; es: boolean }) {
  const copy = (en: string, spanish: string) => es ? spanish : en
  const unknown = copy('Unknown', 'Sin datos')
  const cash = (amount: number | null) => amount == null ? unknown : '$' + amount
  const metrics = [
    [copy('Spots used', 'Plazas ocupadas'), r.held + ' / ' + (r.limit ?? '?')],
    [copy('Pending claims', 'Solicitudes pendientes'), r.pending ?? unknown],
    ...(r.kind === 'faab' ? [
      [copy('FAAB left', 'FAAB restante'), cash(r.balance)],
      [copy('Pending bids', 'Pujas pendientes'), cash(r.outstanding)],
    ] : r.kind === 'priority' ? [[copy('Priority', 'Prioridad'), r.priority ?? unknown]] : []),
  ]
  const add = r.status === 'ready' || r.status === 'provider'
  return (
    <div className="af-waiver-facts">
      <h3>{add ? copy('Add ', 'Añadir ') : r.status === 'monitor' ? copy('Watch ', 'Seguir ') : copy('Hold off on ', 'Espera con ')}{r.player} · {r.position}</h3>
      <p><strong>{r.drop ? copy('Drop if awarded', 'Dar de baja si se aprueba') + ' · ' + r.drop :
        r.limit != null && r.held < r.limit ? copy('No drop needed', 'Sin bajas') : copy('Check roster space', 'Revisa las plazas')}</strong>
        {r.kind === 'faab' && <> · {copy('Suggested bid', 'Puja sugerida')} <b>{cash(r.bid)}</b></>}</p>
      <p>{r.reason}</p>
      <dl>{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {r.partial && <p>{copy('Only part of the player pool was ranked.', 'Solo se evaluó una parte de los jugadores.')}</p>}
      {r.outstanding != null && r.balance != null && r.bid != null && r.outstanding + r.bid > r.balance &&
        <p>{copy('Your pending bids plus this bid exceed your balance. Review claim order.', 'Tus pujas pendientes y esta puja superan el saldo. Revisa el orden.')}</p>}
      <p>{es ? spanishReviewMessage[r.message] ?? r.message : r.message}</p>
    </div>
  )
}

export function WaiverDecisionCard({ language, ...props }: Omit<Props, 'es'> & { language: string }) {
  return <ScopedCard key={JSON.stringify([props.leagueId, props.rosterId])} {...props} es={language === 'es'} />
}

function ScopedCard({ leagueId, rosterId, es }: Props) {
  const [review, setReview] = useState<WaiverReview | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const active = useRef(true)
  useEffect(() => { active.current = true; return () => { active.current = false } }, [])
  const copy = (en: string, spanish: string) => es ? spanish : en

  async function run(submit: boolean) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setNotice('')
    setConfirm(false)
    setWarning(null)
    let sent = false
    try {
      const response = await fetch('/api/ai/waivers/recommend', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ leagueId, reviewOnly: true }), cache: 'no-store',
      })
      if (!response.ok) {
        setReview(null)
        setNotice(response.status === 402 ? copy('Chimmy recommendations require AF Pro.', 'Las recomendaciones de Chimmy requieren AF Pro.') :
          response.status === 403 ? copy('Waiver help is disabled for this league.', 'La ayuda para reclamos está desactivada en esta liga.') :
          copy('Waiver review unavailable. Try again.', 'No se pudo revisar. Vuelve a intentarlo.'))
        return
      }
      const data = await response.json()
      const next: WaiverReview | null = data.review ?? null
      if (!next || next.leagueId !== leagueId || (rosterId && next.rosterId !== rosterId)) {
        setReview(null)
        setNotice(!next && data.insufficientData === false
          ? copy('Keep your roster. No qualifying pickup right now.', 'Conserva tu plantilla. No hay fichajes recomendados.')
          : copy('No verified recommendation for this roster. Check league data.', 'Sin recomendación verificada. Revisa los datos de la liga.'))
        return
      }
      setReview(next)
      if (!submit) return
      if (!active.current || !confirm || !next.claim || next.imported || next.status !== 'ready' || JSON.stringify(review) !== JSON.stringify(next)) {
        setNotice(copy('The review changed. Check the new details before confirming.', 'La propuesta cambió. Revísala antes de confirmar.'))
        return
      }
      sent = true
      const result = await fetch('/api/waiver-wire/leagues/' + encodeURIComponent(leagueId) + '/claims', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-af-roster-id': next.rosterId },
        body: JSON.stringify({ ...next.claim, ...(warning ? { confirmLineupWarning: true } : {}) }),
      })
      const body = await result.json()
      if (!result.ok && body.code === 'LINEUP_WARNING' && body.error) {
        setWarning(body.error)
        setConfirm(true)
        return
      }
      setReview(null)
      setNotice(result.ok ? copy('Claim submitted for ', 'Solicitud enviada para ') + next.player +
        (body.fcfsProcessWarning ? copy('. Check processing on the waiver wire.', '. Revisa el estado del reclamo.') : '') :
        body.error || copy('Claim rejected. Refresh the review.', 'Solicitud rechazada. Actualiza la propuesta.'))
    } catch {
      setReview(null)
      setNotice(sent ? copy('Submission status unknown. Check pending claims before retrying.', 'Estado incierto. Revisa las solicitudes antes de repetir.') :
        copy('Could not verify this recommendation. Try again.', 'No se pudo verificar. Vuelve a intentarlo.'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }

  return <section className="af-frame af-waiver-review" aria-busy={busy}>
    <h2>{copy('Waiver pick', 'Fichaje recomendado')} <span>Chimmy</span></h2>
    {review && <WaiverReviewDetails review={review} es={es} />}
    {notice && <p role="status">{notice}</p>}
    {warning && <p role="alert">{warning}</p>}
    <div className="af-waiver-actions">
      {review?.claim && !review.imported && review.status === 'ready' && (confirm ?
        <button type="button" disabled={busy} onClick={() => run(true)}>
          {warning ? copy('Accept lineup risk and submit', 'Aceptar riesgo y enviar') : copy('Confirm and submit claim', 'Confirmar y enviar solicitud')}
        </button> :
        <button type="button" disabled={busy} onClick={() => setConfirm(true)}>{copy('Review claim', 'Revisar solicitud')}</button>)}
      {confirm ? <button type="button" onClick={() => { setConfirm(false); setWarning(null) }}>{copy('Cancel', 'Cancelar')}</button> :
        <button type="button" disabled={busy} onClick={() => run(false)}>{busy ? copy('Checking…', 'Verificando…') :
          review ? copy('Refresh', 'Actualizar') : copy('Check waivers', 'Revisar reclamos')}</button>}
      <a href={'/core/waivers?league=' + encodeURIComponent(leagueId)}>{copy('Open waivers', 'Abrir reclamos')}</a>
    </div>
  </section>
}
