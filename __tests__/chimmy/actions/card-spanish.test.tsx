import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: 'es', t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import ChimmyActionCard from '@/components/chimmy/ChimmyActionCard'
import { actionCardText, actionResultText } from '@/lib/chimmy/actions/cardText'
import type { ChimmyActionCard as Card } from '@/lib/chimmy/actions/types'
import { chimmyActionCardMessages } from '@/lib/core-app/messages/chimmyActionCards'
import { PRESET_LABELS, presetStepLabel } from '@/lib/commissioner-hub/automationPresetLabels'
import { englishLeft, hasEnglish } from '../../helpers/englishLeft'

/**
 * The sentences a card can carry that the builder tests do not reach. Those tests read each real card in
 * Spanish too (`helpers/cardInSpanish`); this pins the rest, and what must never be translated.
 */
afterEach(() => cleanup())

const es = (text: string) => actionCardText(text, 'es')
/** The automations that are a plain on/off, so a card can say "Turn off: …". */
const SWITCHES = ['fill_empty_starters', 'draft_as_me', 'eliminated_lineups', 'ir_auto_move', 'tanking_monitor', 'rookie_draft_opens', 'live_rookie_order'] as const

describe('a confirm card in Spanish', () => {
  it.each([
    ['Put 3 players at the top of your queue', 'Poner 3 jugadores al principio de tu cola'],
    ['Add 2 players to your queue', 'Poner 2 jugadores en tu cola'],
    ['Add Puka Nacua to your queue', 'Poner a Puka Nacua en tu cola'],
    ['Take 2 players off your queue', 'Quitar 2 jugadores de tu cola'],
    ['"Smith" matches more than one queued player; ask which one.', '«Smith» coincide con más de un jugador de tu cola: dile a Chimmy cuál.'],
    ["You'd receive 1 more player than you send — you may need to drop someone to fit.", 'Recibirías 1 jugador más de los que envías: quizá tengas que soltar a alguien para que quepan.'],
    ['Already set: Waiver type is already FAAB bidding.', 'Sin cambios. Tipo de reclamos: ya es Pujas con FAAB.'],
    ['Saved — Trade review period is now 24 hours; Trade deadline is now Week 11.', 'Guardado. Periodo de revisión de intercambios: ahora es 24 horas. Fecha límite de intercambios: ahora es Semana 11.'],
    ['Saved — 1 automation setting changed.', 'Guardado: cambió 1 automatización.'],
    ['Queue saved — Puka Nacua, Travis Kelce added; 1 taken off. 2 already-drafted players dropped.', 'Cola guardada: Puka Nacua, Travis Kelce en tu cola; se quitó 1 jugador. Se quitaron 2 jugadores que ya fueron elegidos.'],
    ['Done — benched Tony Pollard for week 4.', 'Listo. A la banca: Tony Pollard (semana 4).'],
    ['Done — started Kyren Williams for week 4.', 'Listo. Titular: Kyren Williams (semana 4).'],
    ['Nothing was sent: Roster would exceed league limit (15).', 'No se envió nada: tu plantilla pasaría del límite de la liga (15).'],
    ["Nothing was sent: This trade would put your team over the league's roster limit (15). Choose 1 player to drop.", 'No se envió nada: este intercambio dejaría a tu equipo por encima del límite de la liga (15). Elige 1 jugador que soltar.'],
    ['Nothing was sent: Trade deadline passed after Week 11.', 'No se envió nada: la fecha límite de intercambios pasó después de la semana 11.'],
  ])('%s', (english, spanish) => {
    expect(es(english)).toBe(spanish)
    expect(actionCardText(english, 'en')).toBe(english)
  })

  it('says every fixed sentence and every automation, on and off, without English', () => {
    const fixed = [...Object.values(chimmyActionCardMessages.en), ...Object.values(PRESET_LABELS), ...SWITCHES.map((key) => presetStepLabel({ key, on: false }, 'en'))]
    expect(fixed.filter((text) => es(text) === text)).toEqual([])
    /* "Picks" is the word the Automations page already uses in Spanish. */
    expect(fixed.map(es).filter((text) => hasEnglish(text, ['Picks', 'picks']))).toEqual([])
  })

  it("never translates the league's own name, and shows an unknown sentence as it came", () => {
    expect(es('Saved — League name is now Week 5.')).toBe('Guardado. Nombre de la liga: ahora es Week 5.')
    expect(es('Trade offer to Week 5 Warriors')).toBe('Oferta de intercambio para Week 5 Warriors')
    expect(es('Something nobody has written yet.')).toBe('Something nobody has written yet.')
    expect(es('Nothing was saved: The head commissioner said no.')).toBe('No se guardó nada: The head commissioner said no.')
  })

  it('words a lineup refusal from its code when the sentence is new', () => {
    const said = actionResultText({ ok: false, status: 'refused', message: 'A brand new refusal.', code: 'changed' }, 'es')
    expect(said).not.toBe('A brand new refusal.')
    expect(hasEnglish(said)).toBe(false)
  })

  it('shows the whole card, and its result, in Spanish — and confirms with the untouched token', async () => {
    const card: Card = {
      actionId: 'a1', kind: 'settings', token: 'signed.token', title: 'Change league settings', week: 0, season: 2026,
      league: { id: 'L1', name: 'KBFL', sport: 'NFL' }, expiresAt: '2099-01-01T00:00:00.000Z', warnings: ['Your queue only: this never makes a pick.'],
      settings: { midSeason: false, changes: [{ label: 'League name', from: 'Week 1', to: 'Rolling waivers' }, { label: 'Waiver type', from: 'Rolling waivers', to: 'FAAB bidding' }] },
    }
    const confirm = vi.fn(async () => ({ ok: true, status: 'executed' as const, message: 'Saved — Waiver type is now FAAB bidding.' }))
    const view = render(<ChimmyActionCard card={card} confirm={confirm} />)
    expect(view.container).toHaveTextContent('Cambiar ajustes de la liga')
    expect(view.container).toHaveTextContent('Turnos rotativos')
    /* The league's own old and new names are a person's words, whatever they look like. */
    expect(view.container).toHaveTextContent('Week 1')
    expect(englishLeft(view.container, ['Week 1', 'Rolling waivers'])).toEqual([])
    fireEvent.click(screen.getByTestId('chimmy-action-confirm'))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Guardado. Tipo de reclamos: ahora es Pujas con FAAB.'))
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ token: 'signed.token' }))
  })
})
