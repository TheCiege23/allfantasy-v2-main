'use client'

import { useEffect, useState } from 'react'
import { useOptionalLanguage } from '@/components/i18n/LanguageProviderClient'
import type { WeeklyMockBoardState } from '@/lib/mock-draft/weeklyBoardTypes'

export function WeeklyMockBoards({ leagueId, initiallyOpen = false }: { leagueId: string; initiallyOpen?: boolean }) {
  const { language } = useOptionalLanguage()
  const tr = (en: string, es: string) => language === 'es' ? es : en
  const [open, setOpen] = useState(initiallyOpen)
  const [archive, setArchive] = useState<WeeklyMockBoardState | null>(null)
  const [error, setError] = useState(false)
  const [index, setIndex] = useState(0)
  const [round, setRound] = useState(1)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setError(false)
    const params = new URLSearchParams({ leagueId, view: 'weekly-boards' })
    void fetch('/api/mock-draft?' + params, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Weekly mock boards could not be read')
        setArchive(await response.json())
      })
      .catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [leagueId, open, retry])

  const board = archive?.boards[index] ?? archive?.boards[0]
  const previous = archive?.boards[index + 1]
  const accuracy = board ? archive?.resultsBySavedDate?.[board.savedAt] : undefined
  const oldPicks = new Map(previous?.picks.map((pick) => [pick.overall, pick]))
  const labels = new Map(board?.seats.map((seat) => [seat.slot, seat.label]))
  const date = (value: string) => new Intl.DateTimeFormat(language === 'es' ? 'es-US' : 'en', { dateStyle: 'medium' }).format(new Date(value))

  return (
    <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)} className="mt-3 rounded-xl border border-white/10 px-3 text-sm">
      <summary className="min-h-[44px] cursor-pointer py-3 font-semibold text-white">
        {tr('Saved weekly mock boards', 'Simulacros semanales guardados')}
      </summary>
      <div className="space-y-3 pb-3 text-white/75">
        {error ? (
          <div role="alert">
            {tr('Could not load the boards.', 'No se pudieron cargar los simulacros.')}
            {' '}
            <button type="button" className="min-h-[44px] underline" onClick={() => setRetry((value) => value + 1)}>
              {tr('Try again', 'Reintentar')}
            </button>
          </div>
        ) : null}
        {!archive && !error ? <p role="status">{tr('Loading saved boards…', 'Cargando simulacros…')}</p> : null}
        {archive?.status === 'waiting' ? <p>{tr('The first board appears after a weekly refresh.', 'El primer simulacro aparece después de una actualización semanal.')}</p> : null}
        {archive?.status === 'rankings_unavailable' ? <p>{tr('Chimmy needs a complete player pool to save the next board.', 'Chimmy necesita un grupo completo de jugadores para guardar el siguiente simulacro.')}</p> : null}
        {archive?.status === 'unsupported' ? <p>{tr('Saved boards require a supported league with a snake or linear draft.', 'Los simulacros guardados requieren una liga compatible con un draft en serpiente o lineal.')}</p> : null}
        {board ? (
          <>
            <div className="flex flex-wrap gap-3">
              <label className="flex min-w-0 flex-col gap-1">
                {tr('Saved board', 'Simulacro guardado')}
                <select className="min-h-[44px] rounded-lg bg-[#141824] px-2 text-white" value={index}
                  onChange={(event) => { setIndex(Number(event.target.value)); setRound(1) }}>
                  {archive?.boards.map((entry, i) => <option key={entry.savedAt} value={i}>{date(entry.savedAt)}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                {tr('Round', 'Ronda')}
                <select className="min-h-[44px] rounded-lg bg-[#141824] px-2 text-white" value={round}
                  onChange={(event) => setRound(Number(event.target.value))}>
                  {Array.from({ length: board.rounds }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                </select>
              </label>
            </div>
            <p>
              {board.order === 'official' ? tr('Official pick order', 'Orden oficial de selecciones') : tr('Projected pick order', 'Orden proyectado de selecciones')}
              {board.pool === 'rookie' ? ' · ' + tr('Rookies only', 'Solo novatos') : ''}
              {board.rankingSource === 'stored_pool' ? ' · ' + tr('Stored rankings', 'Clasificación guardada') : ''}
              {board.changeCount != null ? ' · ' + tr(`${board.changeCount} picks changed`, `${board.changeCount} selecciones cambiaron`) : ''}
            </p>
            {accuracy ? <p>
              {tr(
                `${accuracy.matches} of ${accuracy.compared} comparable picks matched the completed draft.`,
                `${accuracy.matches} de ${accuracy.compared} selecciones comparables coincidieron con el draft realizado.`,
              )}
            </p> : null}
            <ol className="divide-y divide-white/10">
              {board.picks.filter((pick) => pick.round === round).map((pick) => {
                const old = oldPicks.get(pick.overall)
                const changed = previous && (old?.playerId !== pick.playerId || old?.ownerSlot !== pick.ownerSlot || old?.keeper !== pick.keeper)
                return (
                  <li key={pick.overall} className="flex min-w-0 items-baseline gap-2 py-2">
                    <span className="w-8 flex-none tabular-nums text-white/60">{pick.overall}</span>
                    <div className="min-w-0 break-words">
                      <strong className="text-white">{pick.name}</strong>
                      <span>{' · '}{pick.position}{' · '}{labels.get(pick.ownerSlot)}</span>
                      {pick.keeper ? <span>{' · '}{tr('Keeper', 'Keeper')}</span> : null}
                      {changed ? <p className="text-cyan-200">{old ? tr(`Previously ${old.name}`, `Antes: ${old.name}`) : tr('New pick', 'Nueva selección')}</p> : null}
                    </div>
                  </li>
                )
              })}
            </ol>
          </>
        ) : null}
      </div>
    </details>
  )
}
