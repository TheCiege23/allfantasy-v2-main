/**
 * The trade grade line inside the Guilly War Room's trade analyzer.
 *
 * It is shared by five War Rooms and was written for dark panels: fixed white text and English only.
 * The Guilly War Room follows the light theme and Spanish readers, so it opts in to theme tokens and
 * a translator. The other four panels pass neither and must render exactly as before.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { WarRoomTradeGradeLine } from '@/app/league/[leagueId]/tabs/WarRoomTradeGradeLine'
import { guillyText } from '@/lib/guillotine/guillySpanish'

const graded = { graded: true as const, letter: 'B' as const, partnerLetter: 'C' as const, label: '', giveValue: 4210, getValue: 4875 }
const es = (s: string) => guillyText('es', s)

afterEach(() => cleanup())

describe('the trade grade line', () => {
  it('reads in Spanish and uses theme colours when the Guilly War Room asks', () => {
    render(<WarRoomTradeGradeLine grade={graded} testId="g" t={es} themed />)
    const line = screen.getByTestId('g')
    expect(line.textContent).toContain('Nota de la liga: tú B · ellos C')
    expect(line.textContent).toContain('Recibes 4,875 por 4,210 en valor de liga')
    expect(line.innerHTML).not.toContain('text-white')
  })

  it('a trade that was not graded says why, in Spanish', () => {
    render(<WarRoomTradeGradeLine grade={{ graded: false, reason: 'Add something to both sides to grade this trade.' }} testId="g" t={es} themed />)
    expect(screen.getByTestId('g-withheld').textContent).toBe('Sin nota: Agrega algo a ambos lados para calificar este intercambio.')
  })

  it('no grade at all still says so', () => {
    render(<WarRoomTradeGradeLine grade={null} testId="g" t={es} themed />)
    expect(screen.getByTestId('g-withheld').textContent).toBe('Sin nota: Este intercambio no se pudo calificar por ahora.')
  })

  it('redraft, keeper and best ball take the colour of their own panel instead of fixed white', () => {
    render(<WarRoomTradeGradeLine grade={graded} testId="g" inherit />)
    const line = screen.getByTestId('g')
    expect(line.textContent).toContain('League grade: You B · Them C')
    expect(line.innerHTML).not.toContain('text-white')
    expect(line.innerHTML).not.toContain('var(--text')
  })

  it('a War Room that passes no option reads as before', () => {
    render(<WarRoomTradeGradeLine grade={graded} testId="g" />)
    const line = screen.getByTestId('g')
    expect(line.textContent).toContain('League grade: You B · Them C')
    expect(line.textContent).toContain('You get 4,875 for 4,210 in league value')
    expect(line.innerHTML).toContain('text-white/85')
  })
})
