import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn() }))
const profile = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))
vi.mock('@/lib/user-settings', () => ({ getSettingsProfile: vi.fn(async () => profile.value) }))
vi.mock('@/lib/chimmy-alerts/ChimmyAlertPreferencesService', () => ({ loadChimmyAlertPreferences: vi.fn(async () => null) }))

import type { OptimizerPlayer } from '@/lib/chimmy/lineupOptimizerGrounding'
import { renderLineupCheck, type LeagueLineupCheck, type LineupIssue } from '@/lib/chimmy-alerts/lineupCheck'
import { proactiveDeliveryDeps } from '@/lib/chimmy-alerts/proactiveDelivery'
import { renderSportWaiverCheck, type SportWaiverPick } from '@/lib/chimmy-alerts/sportWaiverCheck'
import { renderWaiverCheck, type WaiverPick } from '@/lib/chimmy-alerts/waiverCheck'
import { weeklyCheckMessages } from '@/lib/chimmy-alerts/weeklyCheckMessages'
import type { WaiverPlayer } from '@/lib/core-app/waiversBoard'
import { missingMessages } from '@/lib/i18n/messages'

/**
 * Chimmy's weekly lineup and waiver checks for somebody who reads AllFantasy in Spanish: the bell, the
 * phone, the email and the question the alert types. The English is pinned by each check's own tests.
 */

const p = (name: string, over: Partial<OptimizerPlayer> = {}): OptimizerPlayer =>
  ({ playerId: name, name, position: 'WR', team: 'BUF', injury: null, points: 10, ...over })
const wp = (name: string, over: Partial<WaiverPlayer> = {}): WaiverPlayer =>
  ({ playerId: name, name, position: 'RB', team: 'PIT', imageUrl: null, projected: 14, ownPct: null, startPct: null, ...over })

const ISSUES: LineupIssue[] = [
  { kind: 'empty_slots', count: 1 },
  { kind: 'empty_slots', count: 3 },
  { kind: 'no_projection', player: p('Bo Nix'), reason: 'bye' },
  { kind: 'no_projection', player: p('Joe Mixon', { team: null }), reason: 'no_team' },
  { kind: 'ruled_out', player: p('Puka Nacua', { injury: 'Out' }) },
  { kind: 'ruled_out', player: p('Rashee Rice', { injury: 'Suspension' }) },
  { kind: 'ruled_out', player: p('Tyreek Hill', { injury: 'IR' }) },
  { kind: 'reshuffle', start: [p('Tank Dell')], bench: [p('Rashid Shaheed')], gain: 6 },
  { kind: 'reshuffle', start: [p('Tank Dell'), p('Zay Flowers')], bench: [p('Rashid Shaheed'), p('Mike Evans')], gain: null },
  { kind: 'reshuffle', start: [p('Tank Dell')], bench: [], gain: 2.5 },
] as LineupIssue[]

const lineup = (issues: LineupIssue[], leagueName = 'Los Reyes'): LeagueLineupCheck => ({ leagueId: `id-${leagueName}`, leagueName, week: 3, issues })
const pick = (over: Partial<WaiverPick> = {}): WaiverPick =>
  ({ leagueId: 'L1', leagueName: 'Los Reyes', week: 4, add: wp('Jaylen Warren'), drop: wp('Zack Moss'), netGain: 4.3, faabRemaining: 57, ...over })
const sportPick = (sport: string, basis: SportWaiverPick['basis'], over: Partial<SportWaiverPick> = {}): SportWaiverPick =>
  ({ sport, basis, leagueId: `L-${sport}`, leagueName: 'Los Reyes', add: wp('Nick Richards'), drop: wp('Kris Dunn'), netGain: 4.3, faabRemaining: null, ...over })

const es = { baseUrl: 'https://allfantasy.ai', language: 'es' }
type Rendered = NonNullable<ReturnType<typeof renderLineupCheck>>
/** What a person reads: tags, styles and links out of the email, everything else kept. */
const words = (m: Pick<Rendered, 'title' | 'body' | 'actionLabel' | 'email'>) =>
  [m.title, m.body, m.actionLabel, m.email.subject, m.email.html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')].join('\n')
const ENGLISH = /\b(the|your|you|and|is|are|on|at|over|across|under|this|week|game|start|starting|starter|bench|listed|empty|spot|spots|add|drop|left|projected|review|view|turn|manage|notifications|lineup|check|pick|picks|pickup|waivers?|upgrades?|leagues?|scoring|default|college|confirm|before)\b/i

describe('every alert, in Spanish', () => {
  const all: Array<[string, Rendered]> = [
    ...ISSUES.map((issue, i): [string, Rendered] => [`lineup ${i} ${issue.kind}`, renderLineupCheck([lineup([issue])], es)!]),
    ['lineup, no league name', renderLineupCheck([lineup([ISSUES[0]!], ' ')], es)!],
    ['lineup, two leagues', renderLineupCheck([lineup([ISSUES[0]!]), lineup([ISSUES[4]!], 'Los Lobos')], es)!],
    ['waiver', renderWaiverCheck([pick()], es)!],
    ['waiver, no FAAB or name', renderWaiverCheck([pick({ faabRemaining: null, leagueName: '' })], es)!],
    ['waiver, two', renderWaiverCheck([pick(), pick({ leagueId: 'L2' })], es)!],
    ...(['NBA', 'NCAAB', 'NCAAF', 'NHL', 'MLB', 'SOCCER'] as const).flatMap((sport): Array<[string, Rendered]> =>
      (['season_per_game_af_default', 'season_per_game_league', 'league_value_board'] as const).map((basis) =>
        [`${sport} ${basis}`, renderSportWaiverCheck([sportPick(sport, basis, { faabRemaining: 12 })], es)!])),
    ['two sports', renderSportWaiverCheck([sportPick('NBA', 'season_per_game_af_default'), sportPick('NCAAB', 'season_per_game_af_default')], es)!],
  ]

  it.each(all)('%s leaves no English behind', (_name, message) => {
    expect(words(message)).not.toMatch(ENGLISH)
    expect(message.email.html).toContain('<html lang="es">')
    expect(message.email.html).toContain('Gestionar notificaciones')
    expect(message.email.html).toContain('Activar alertas')
  })

  it('the hunt for English can find some', () => {
    expect(words(renderLineupCheck([lineup([ISSUES[4]!])], { baseUrl: es.baseUrl })!)).toMatch(ENGLISH)
    expect(words(renderWaiverCheck([pick()], { baseUrl: es.baseUrl })!)).toMatch(ENGLISH)
  })

  it('every line has a translation', () => {
    expect(missingMessages(weeklyCheckMessages, 'es')).toEqual([])
  })
})

describe('what it says', () => {
  it('the lineup check', () => {
    const m = renderLineupCheck([lineup([ISSUES[4]!, ISSUES[7]!, ISSUES[2]!])], es)!
    expect(m.title).toBe('Chimmy revisó tu alineación: 2 cambios en Los Reyes')
    expect(m.body).toBe(
      'Los Reyes: Bo Nix (WR, BUF) es titular, pero descansa en la semana 3. ' +
      'Puka Nacua (WR, BUF) es titular, pero figura como «Fuera». ' +
      'Alinea a Tank Dell en lugar de Rashid Shaheed (+6.0 pts proyectados).',
    )
    expect(m.actionLabel).toBe('Revisar alineación')
    expect(renderLineupCheck([lineup([ISSUES[8]!])], es)!.body)
      .toBe('Los Reyes: Alinea a Tank Dell y Zay Flowers y deja en la banca a Rashid Shaheed y Mike Evans.')
  })

  it('an injury word is translated, and an abbreviation stays', () => {
    const body = (i: number) => renderLineupCheck([lineup([ISSUES[i]!])], es)!.body
    expect(body(5)).toContain('«Suspendido»')
    expect(body(6)).toContain('«IR»')
  })

  it('the waiver checks', () => {
    const nfl = renderWaiverCheck([pick()], es)!
    expect(nfl.title).toBe('Chimmy recomienda a Jaylen Warren para Los Reyes (+4.3 pts)')
    expect(nfl.body).toBe('Los Reyes: añade a Jaylen Warren (RB, PIT) y suelta a Zack Moss — +4.3 pts proyectados en la semana 4 · te quedan $57 de FAAB.')
    expect(renderSportWaiverCheck([sportPick('NBA', 'season_per_game_league'), sportPick('NCAAB', 'season_per_game_league')], es)!.title)
      .toBe('Agentes libres de Chimmy: 2 mejoras en tus ligas de NBA y baloncesto universitario')
  })

  it('types its question for Chimmy in Spanish, from the bell and the email', () => {
    const prompt = (href: string) => new URL(href, 'https://x.test').searchParams.get('prompt')
    const l = renderLineupCheck([lineup([ISSUES[0]!])], es)!
    const w = renderWaiverCheck([pick()], es)!
    expect(prompt(l.actionHref)).toBe('Arma mi mejor alineación para esta semana')
    expect(prompt(w.actionHref)).toBe('¿Debo añadir a Jaylen Warren y soltar a Zack Moss?')
    expect(w.email.html).toContain(encodeURIComponent('¿Debo').replace(/%20/g, '+'))
    // The tag that counts an open, and the league, are not words and do not change.
    expect(new URL(w.actionHref, 'https://x.test').searchParams.get('from')).toBe('waiver_check')
    expect(new URL(w.actionHref, 'https://x.test').searchParams.get('leagueId')).toBe('L1')
  })
})

describe('whose language it is', () => {
  const load = async (value: Record<string, unknown> | null) => {
    profile.value = value
    return proactiveDeliveryDeps.loadSettings('u1')
  }

  it('is the one the person reads AllFantasy in', async () => {
    expect(await load({ notificationPreferences: null, preferredLanguage: 'es' })).toMatchObject({ language: 'es' })
    expect((await load({ notificationPreferences: null, preferredLanguage: 'en' }))?.language).toBe('en')
  })

  it('is English when they never chose one', async () => {
    const settings = await load({ notificationPreferences: null, preferredLanguage: null })
    expect(settings?.language).toBeUndefined()
    expect(renderWaiverCheck([pick()], { language: settings?.language })!.title).toBe("Chimmy's waiver pick for Los Reyes: Jaylen Warren (+4.3 pts)")
  })
})
