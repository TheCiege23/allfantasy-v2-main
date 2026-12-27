'use client'

import { useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { WeekCheck } from '@/lib/season-week/checkLeagueWeek'

export default function LeagueWeekCheck({ leagueId }: { leagueId: string }) {
  const es = useOptionalLanguage().language === 'es'
  const [result, setResult] = useState<WeekCheck | 'error' | null>(null)
  const [busy, setBusy] = useState(false)
  async function check() {
    setBusy(true)
    setResult(null)
    try {
      const response = await fetch('/api/leagues/' + encodeURIComponent(leagueId) +
        '/specialty-automation/schedule?check=week', { cache: 'no-store' })
      if (!response.ok) throw new Error()
      setResult((await response.json()).check)
    } catch {
      setResult('error')
    } finally { setBusy(false) }
  }
  return <section className="rounded-xl border border-slate-700 p-4 text-sm text-slate-200">
    <button type="button" className="font-semibold text-sky-300 underline underline-offset-4" disabled={busy} onClick={check}>
      {busy ? (es ? 'Consultando…' : 'Checking…') : (es ? 'Consultar el estado de la temporada' : 'Check season progress')}
    </button>
    <div role="status" className="space-y-2">
      {result === 'error' ? <p>{es ? 'No se pudo consultar. Verifica el acceso del propietario.' : 'Could not check progress. Verify owner access.'}</p> :
        result?.kind === 'unavailable' ? <p>{es ? 'Sin semana o período activo disponible.' : 'No active regular week or period available.'}</p> :
        result?.kind === 'period' ? <>
          <p>{es ? 'Período' : 'Period'} {result.period} · {result.started
            ? (es ? 'Ceremonia iniciada' : 'Ceremony started') : (es ? 'Ceremonia pendiente' : 'Ceremony pending')}</p>
          {result.next && <p>{es ? 'Próximo inicio programado' : 'Next scheduled start'} · {new Date(result.next).toLocaleString(es ? 'es-US' : 'en')}</p>}
          {result.hosted && <p>{es ? 'El anfitrión debe verificar la ceremonia y abrir el próximo período desde Survivor Guillotine.' :
            'Hosted league. Review the ceremony and open the next period in Survivor Guillotine when ready.'}</p>}
        </> : result?.kind === 'weekly' && <>
          <p>{es ? 'Semana' : 'Week'} {result.week} · {result.games - result.unfinished}/{result.games} {es ? 'enfrentamientos finalizados' : 'head-to-head matchups final'}</p>
          {result.providerPending !== null && <p>{result.providerPending} {es ? 'partidos pendientes del proveedor' : 'provider games awaiting final status'}</p>}
          {result.mismatched > 0 && <p>{result.mismatched}/{result.teams} {es ? 'plantillas vacías o diferentes. Compara el draft y las transacciones.' :
            'active rosters are empty or disagree with scoring records. Review draft and transaction history.'}</p>}
          {!!result.noStarters && <p>{result.noStarters}/{result.teams} {es ? 'equipos sin titulares actuales. Verifica la alineación original antes de corregir el marcador.' :
            'teams have no current starters. Verify the original lineup before correcting scores.'}</p>}
          <p className="text-xs">{es ? 'Solo consulta. No cambia marcadores ni avanza la semana.' :
            'Read only. This check leaves scores and week progression unchanged.'}</p>
        </>}
    </div>
  </section>
}
