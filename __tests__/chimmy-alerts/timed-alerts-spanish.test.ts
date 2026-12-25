import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn() }))

import type { OptimizerPlayer } from '@/lib/chimmy/lineupOptimizerGrounding'
import type { FaabBidPlan } from '@/lib/chimmy/tools/faabBidTool'
import type { LeagueLineupCheck, LineupIssue } from '@/lib/chimmy-alerts/lineupCheck'
import { renderChopRelease } from '@/lib/chimmy-alerts/chopRelease'
import { renderBestBallDepth } from '@/lib/chimmy-alerts/runBestBallDepthCheck'
import { renderSlateLock } from '@/lib/chimmy-alerts/slateLockCheck'
import { timedAlertMessages } from '@/lib/chimmy-alerts/timedAlertMessages'
import type { Dash34DepthAlert } from '@/lib/core-app/dash34'
import { missingMessages } from '@/lib/i18n/messages'

/**
 * Chimmy's less common alerts for somebody who reads AllFantasy in Spanish. The English is pinned by
 * each alert's own tests, which this change leaves as they were.
 */

const p = (name: string, over: Partial<OptimizerPlayer> = {}): OptimizerPlayer =>
  ({ playerId: name, name, position: 'WR', team: 'BUF', injury: null, points: 10, ...over })
const later = (name: string) => p(name, { team: 'DAL' })
const SLATE = new Date('2026-10-09T00:15:00Z')
const NOW = new Date('2026-10-08T23:15:00Z')
const inSlate = (x: OptimizerPlayer) => x.team === 'BUF' || x.team == null
const league = (issues: LineupIssue[], leagueName = 'Los Reyes'): LeagueLineupCheck => ({ leagueId: `id-${leagueName}`, leagueName, week: 5, issues })
const lock = (found: LeagueLineupCheck[], language: string | undefined = 'es') => renderSlateLock(found, SLATE, NOW, inSlate, language)!

const depth = (over: Partial<Dash34DepthAlert> = {}): Dash34DepthAlert =>
  ({ leagueId: 'BB1', leagueName: 'Los Reyes', platform: 'sleeper', href: '/core/my-team', waiversHref: '/core/waivers', position: 'QB', rostered: 2, healthy: 0, out: 2, questionable: 0, needed: 1, tone: 'bad', flagged: [], ...over }) as Dash34DepthAlert

const bid = (id: string, ceiling: number | null, displacedName: string | null = null) => ({ id, name: `Jugador ${id}`, ceiling, displacedName })
const plan = (over: Record<string, unknown> = {}) => ({ status: 'ok', outcome: 'bid', remaining: 88, upgrades: [bid('a', 21, 'Mike Evans'), bid('b', 9)], ...over }) as unknown as FaabBidPlan
const chop = (over: Partial<Parameters<typeof renderChopRelease>[0]> = {}) =>
  renderChopRelease({ leagueId: 'L1', leagueName: 'Los Reyes', choppedTeamNames: ['Los Lobos'], releasedIds: ['a', 'b', 'c', 'd', 'e'], plan: plan(), baseUrl: 'https://allfantasy.ai', language: 'es', ...over })!

const ENGLISH =
  /\b(the|your|you|and|is|are|on|at|over|across|under|this|that|those|week|game|games|start|starting|bench|benches|empty|spot|spots|left|projected|turn|preferences|change|lineups?|lock|fix|fixes|waivers?|upgrades?|leagues?|scoring|healthy|out|questionable|thin|grab|before|kickoff|chop|chopped|players?|hit|hold|bid|plan is|wait|want|these|roster|rosters|team)\b/i
const words = (parts: Array<string | null | undefined>) =>
  parts.filter(Boolean).join('\n').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\bbest ball\b/gi, ' ')

const LOCKS: Array<[string, LeagueLineupCheck[]]> = [
  ['one empty spot', [league([{ kind: 'empty_slots', count: 1 }])]],
  ['empty spots', [league([{ kind: 'empty_slots', count: 3 }])]],
  ['a bye', [league([{ kind: 'no_projection', player: p('Bo Nix'), reason: 'bye' }])]],
  ['no team', [league([{ kind: 'no_projection', player: p('Joe Mixon', { team: null }), reason: 'no_team' }])]],
  ['a swap', [league([{ kind: 'reshuffle', start: [p('Tank Dell')], bench: [p('Rashid Shaheed')], gain: 6 }])]],
  ['start only', [league([{ kind: 'reshuffle', start: [p('Tank Dell'), p('Zay Flowers')], bench: [], gain: null }])]],
  ['bench only, one left for later', [league([{ kind: 'reshuffle', start: [later('Tank Dell')], bench: [p('Rashid Shaheed')], gain: 6 }])]],
  ['two leagues, both with later moves', ['Los Reyes', 'Los Lobos'].map((n) => league([{ kind: 'reshuffle', start: [later('Tank Dell')], bench: [p('Rashid Shaheed')], gain: 6 }], n))],
  ['more leagues than fit', Array.from({ length: 9 }, (_, i) => league([{ kind: 'reshuffle', start: [p('Tank Dell')], bench: [p('Rashid Shaheed')], gain: 6 }], `Liga ${i}`))],
]

describe('no English is left', () => {
  it.each(LOCKS)('lineups about to lock: %s', (_name, found) => {
    const m = lock(found)
    expect(words([m.title.replace(' ET', ''), m.body, m.actionLabel, m.smsBody])).not.toMatch(ENGLISH)
    expect(m.body.length).toBeLessThanOrEqual(280)
    expect(new URL(m.actionHref, 'https://x').searchParams.get('prompt')).not.toMatch(ENGLISH)
  })

  it.each<[string, Dash34DepthAlert[]]>([
    ['one position', [depth()]],
    ['two in one league', [depth(), depth({ position: 'TE', rostered: 1, out: 0, questionable: 1 })]],
    ['two leagues', [depth(), depth({ leagueId: 'BB2', leagueName: 'Los Lobos', questionable: 1 })]],
  ])('best ball: %s', (_name, alerts) => {
    const m = renderBestBallDepth(alerts, 'es')!
    expect(words([m.title, m.body, m.actionLabel])).not.toMatch(ENGLISH)
    expect(m.body.length).toBeLessThanOrEqual(280)
  })

  it.each<[string, Partial<Parameters<typeof renderChopRelease>[0]>]>([
    ['bids', {}],
    ['more bids than are named', { plan: plan({ upgrades: ['a', 'b', 'c', 'd', 'e'].map((id) => bid(id, 5)) }) }],
    ['two teams, no names', { choppedTeamNames: ['', ' '], leagueName: '' }],
    ['no team at all', { choppedTeamNames: [] }],
    ['save it', { plan: plan({ outcome: 'save', upgrades: [] }) }],
    ['save it, no FAAB on file', { plan: plan({ outcome: 'save', upgrades: [], remaining: null }), releasedIds: ['a'] }],
    ['nobody released helps', { plan: plan({ upgrades: [bid('z', 4)] }) }],
    ['nobody confirmed', { eligibleReleasedIds: new Set<string>() }],
    ['no amounts', { plan: plan({ upgrades: [bid('a', null, 'Mike Evans')] }) }],
  ])('a chop: %s', (_name, over) => {
    const m = chop(over)
    expect(words([m.title, m.body, m.actionLabel, m.email.subject, m.email.html])).not.toMatch(ENGLISH)
    expect(m.email.html).toContain('<html lang="es">')
    expect(m.email.html).toContain('Cambiar preferencias')
    expect(new URL(m.actionHref, 'https://x').searchParams.get('prompt')).toBe(timedAlertMessages.es!.chopPrompt)
  })

  it('the hunt for English can find some', () => {
    const a = lock(LOCKS[4]![1], 'en')
    const b = renderBestBallDepth([depth()])!
    const c = chop({ language: undefined })
    for (const m of [a, b, c]) expect(words([m.title])).toMatch(ENGLISH)
    expect(words([c.email.html])).toMatch(ENGLISH)
  })

  it('every line has a translation', () => expect(missingMessages(timedAlertMessages, 'es')).toEqual([]))
})

describe('what they say', () => {
  it('lineups about to lock', () => {
    const m = lock(LOCKS[6]![1])
    expect(m.title).toBe('Las alineaciones cierran en 60 min (8:15 PM ET): 1 cambio en Los Reyes')
    expect(m.body).toBe('Los Reyes: Deja en la banca a Rashid Shaheed (WR, BUF).\nEl resto de ese cambio puede esperar a los próximos partidos.')
    expect(m.actionLabel).toBe('Preguntar a Chimmy')
    expect(lock(LOCKS[4]![1]).body).toBe('Los Reyes: Alinea a Tank Dell (WR, BUF) y deja en la banca a Rashid Shaheed (WR, BUF) (+6.0 pts proyectados).')
    expect(lock(LOCKS[8]![1]).body).toMatch(/\n\+\d+ ligas más\.$/)
  })

  it('the text message has no accents, which would double what it costs to send', () => {
    // eslint-disable-next-line no-control-regex
    expect(lock(LOCKS[0]![1]).smsBody).toMatch(/^[\x20-\x7e]{1,160}$/)
  })

  it('best ball', () => {
    const m = renderBestBallDepth([depth({ out: 1, questionable: 1 })], 'es')!
    expect(m.title).toBe('Best ball: no te queda ningún QB sano en Los Reyes')
    expect(m.body).toContain('Los Reyes — QB: 0 de 2 sanos (1 fuera, 1 en duda)')
    expect(m.actionLabel).toBe('Buscar un reemplazo')
  })

  it('a chop', () => {
    const m = chop()
    expect(m.title).toBe('Eliminación en Los Reyes: el plan de ofertas de Chimmy')
    expect(m.body).toBe('Los Lobos quedó eliminado: 5 jugadores pasaron a ser agentes libres. Tu plan: ofrece hasta $21 por Jugador a (Mike Evans va a la banca), $9 por Jugador b.')
    expect(chop({ choppedTeamNames: ['Los Lobos', 'Los Osos'], releasedIds: ['a'] }).body).toMatch(/^Los Lobos y Los Osos quedaron eliminados: 1 jugador pasó a ser agente libre\./)
  })

  it('a language with no translation reads English', () => {
    expect(lock(LOCKS[0]![1], 'fil')).toEqual(lock(LOCKS[0]![1], 'en'))
    expect(chop({ language: 'fil' }).body).toBe(chop({ language: undefined }).body)
  })
})
