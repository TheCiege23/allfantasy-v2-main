import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: vi.fn() }))

import { describeDraftStyle, describeNotEnoughHistory, describeStyleReference } from '@/lib/draft-room/draftAsMeAutopick'
import { autoPickReasonText, draftEventText, draftTipText, recommendationReasonText } from '@/lib/draft-room/draftChatText'
import { describeCommissionerPickEdit, describeDraftPickTrade } from '@/lib/draft-room/postDraftRoomEventChat'

/**
 * The sentences the app stores in the draft chat, read back in Spanish. They are made by the code that
 * really writes them, so a reworded writer fails here instead of quietly going back to English.
 */

const es = (e: { title: string; detail: string }) => draftEventText(e, 'es')
const src = (f: string) => readFileSync(resolve(process.cwd(), f), 'utf8')

describe('pick trades and commissioner changes', () => {
  it('a trade', () => {
    const trade = describeDraftPickTrade({ proposerName: 'Los Reyes', receiverName: 'Los Lobos', giveRound: 2, receiveRound: 3 })
    expect(es(trade)).toEqual({ title: 'Intercambio de picks', detail: 'Los Reyes envió su pick de la ronda 2 a Los Lobos por un pick de la ronda 3.' })
    expect(es(describeDraftPickTrade({ proposerName: '', receiverName: '', giveRound: 1, receiveRound: 4 })).detail).toBe('Un equipo envió su pick de la ronda 1 a otro equipo por un pick de la ronda 4.')
    expect(draftEventText(trade, 'en')).toEqual(trade)
  })

  it.each([
    ['REMOVE_PLAYER_FROM_PICK', { oldPlayerName: 'Bo Nix' }, 'Se quitó a Bo Nix del pick 2.07.'],
    ['REMOVE_PLAYER_FROM_PICK', {}, 'Se vació el pick 2.07.'],
    ['REPLACE_PLAYER_ON_PICK', { oldPlayerName: 'Bo Nix', newPlayerName: 'Drake Maye' }, 'Se cambió a Bo Nix por Drake Maye en el pick 2.07.'],
    ['REPLACE_PLAYER_ON_PICK', { newPlayerName: 'Drake Maye' }, 'Se cambió el jugador del pick 2.07: ahora es Drake Maye.'],
    ['REPLACE_PLAYER_ON_PICK', {}, 'Se cambió el jugador del pick 2.07.'],
    ['ASSIGN_PLAYER_TO_PICK', { newPlayerName: 'Drake Maye', newOwnerName: 'Los Reyes' }, 'Se puso a Drake Maye en el pick 2.07 para Los Reyes.'],
    ['ASSIGN_PLAYER_TO_PICK', { newPlayerName: 'Drake Maye' }, 'Se puso a Drake Maye en el pick 2.07.'],
    ['ASSIGN_PLAYER_TO_PICK', {}, 'Se completó el pick 2.07.'],
    ['CHANGE_PICK_OWNER', { oldOwnerName: 'Los Reyes', newOwnerName: 'Los Lobos' }, 'El pick 2.07 pasó de Los Reyes a Los Lobos.'],
    ['CHANGE_PICK_OWNER', { newOwnerName: 'Los Lobos' }, 'El pick 2.07 pasó a Los Lobos.'],
    ['CHANGE_PICK_OWNER', {}, 'Cambió el dueño del pick 2.07.'],
  ] as const)('%s %j', (action, names, want) => {
    expect(es(describeCommissionerPickEdit({ action, pickLabel: '2.07', ...names }))).toEqual({ title: 'Cambio del comisionado', detail: want })
  })

  it('anything it does not know is shown as stored', () => {
    expect(es({ title: 'Something new', detail: 'A sentence nobody taught it.' })).toEqual({ title: 'Something new', detail: 'A sentence nobody taught it.' })
  })
})

describe('why Chimmy made an automatic pick', () => {
  const ENGLISH = /\b(your|you|the|and|best|pick was|queue|empty|selected|available|player|from|need|needs|depth|value|picks before|draft like me needs|learned|run in)\b/i

  it('every fixed reason in the code that writes them has Spanish', () => {
    const files = [
      'lib/live-draft-engine/autopickBestAvailableSubmit.ts',
      'lib/live-draft-engine/slow-draft/SlowDraftRuntimeService.ts',
      'app/api/leagues/[leagueId]/draft/autopick-expired/route.ts',
    ]
    const reasons = files.flatMap((f) => [...src(f).matchAll(/'((?:[A-Z])[^'\n]{12,}\.)'/g)].map((m) => m[1]!)).filter((r) => /queue|available|recommendation/i.test(r))
      // The expired-pick route's own refusals: answers to a request, never stored on a pick.
      .filter((r) => !/configured to skip|^No (eligible )?fallback/.test(r))
    expect(reasons.length).toBeGreaterThanOrEqual(9)
    for (const r of new Set(reasons)) {
      expect(autoPickReasonText(r, 'es'), r).not.toBe(r)
      expect(autoPickReasonText(r, 'es')).not.toMatch(ENGLISH)
      expect(autoPickReasonText(r, 'en')).toBe(r)
    }
  })

  it('every clause the recommender can write has Spanish, alone and joined', () => {
    const engine = src('lib/draft-helper/RecommendationEngine.ts')
    const clauses = [...engine.matchAll(/reasonParts\.push\((['`])(.+?)\1\)/g)].map((m) => m[2]!.replace(/\$\{pos\}/g, 'RB'))
    expect(clauses).toHaveLength(8)
    for (const c of [...clauses, 'Best fit for roster and draft position', 'Strong alternative if primary is taken', 'Fallback option']) {
      expect(recommendationReasonText(c, 'es'), c).not.toBeNull()
      expect(recommendationReasonText(c, 'es')!).not.toMatch(ENGLISH)
    }
    expect(recommendationReasonText('fills critical RB need; good value vs ADP', 'es')).toBe('Cubre una necesidad urgente de RB; buen valor frente a su ADP')
    expect(autoPickReasonText("Chimmy's pick for your team: improves WR depth; bye already played", 'es')).toBe('La elección de Chimmy para tu equipo: mejora tu profundidad en WR; ya pasó su semana de descanso')
  })

  it('never half of each: one clause it does not know keeps the whole sentence', () => {
    const mixed = "Chimmy's pick for your team: fills critical RB need; something new"
    expect(autoPickReasonText(mixed, 'es')).toBe(mixed)
    expect(recommendationReasonText('fills critical RB need; something new', 'es')).toBeNull()
  })

  it('Draft like me, in every shape its writers make', () => {
    const ref = describeStyleReference({ ownPicks: 24, drafts: ['Los Reyes', 'Alpha'] })
    for (const reachDelta of [-6.2, 0, 8]) {
      for (const youthLean of [null, 1, -3, 4]) {
        for (const positionShare of [{ RB: 0.4, WR: 0.3 }, {}] as Record<string, number>[]) {
          const style = { reachDelta, youthLean, positionShare, sample: 24 } as unknown as Parameters<typeof describeDraftStyle>[0]
          for (const need of ['', ' Your roster still needed a WR to start.', ' Your roster still needed an RB to start.']) {
            const reason = `${describeDraftStyle(style)}${need} ${ref}`
            const said = autoPickReasonText(reason, 'es')
            expect(said, reason).toMatch(/^Elegido como tú eliges: /)
            expect(said.replace('Los Reyes', '')).not.toMatch(ENGLISH)
          }
        }
      }
    }
    const one = autoPickReasonText(`${describeDraftStyle({ reachDelta: -6, youthLean: 1, positionShare: { RB: 0.4 } } as never)} Your roster still needed an RB to start. ${describeStyleReference({ ownPicks: 1, drafts: ['Los Reyes'] })}`, 'es')
    expect(one).toBe('Elegido como tú eliges: sueles elegir a los jugadores unos 6 picks antes de su ADP, el 40% de tus picks son RB y eliges jugadores cerca de 1 año más jóvenes que el resto de la sala. A tu plantilla aún le faltaba un titular en RB. Lo aprendió de 1 pick tuyo en 1 draft anterior (el último: Los Reyes).')
  })

  it('too little history', () => {
    const said = autoPickReasonText(describeNotEnoughHistory(3), 'es')
    expect(said).toMatch(/^«Draft like me» necesita \d+ picks tuyos de drafts anteriores y tiene 3, así que/)
  })

  it('the scarcity tip, and a tip in the model’s own words', () => {
    expect(draftTipText('Positional scarcity: only 3 TE options remain in your visible pool.', 'es')).toBe('Escasez: solo quedan 3 TE en tu lista visible.')
    expect(draftTipText('Load up on receivers while the room chases backs.', 'es')).toBeNull()
    expect(draftTipText('Load up on receivers while the room chases backs.', 'en')).toBe('Load up on receivers while the room chases backs.')
    expect(src('lib/draft-helper/RecommendationEngine.ts')).toContain('`Positional scarcity: only ${samePosCount} ${pos} options remain in your visible pool.`')
    expect(src('lib/ai/aiDraftHelper.ts')).toContain("'Stay balanced with starters before depth.'")
  })
})
