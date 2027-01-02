/**
 * @vitest-environment jsdom
 *
 * The Commissioner Hub's opening tools in Spanish (2027-01-02): League at a glance, the activity calendar, connected
 * leagues, competitive balance, transaction patterns, and the format screens they open (the tournament cut, Zombie season
 * renewal, the Sleeper rookie order and pick review).
 *
 * Each screen is rendered with the language set to `es` and every text node, aria-label and placeholder is read: no
 * English word may be left. The fixture names (Zed Quill, Ghost Protocol) hold none of those words, so a hit is always our
 * own copy. Then two checks keep the words file honest: every English key is really written somewhere in the code, and
 * every `w('…')` in those screens has a translation.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const lang = vi.hoisted(() => ({ language: 'es' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.language, t: (k: string) => k }),
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))

import { AdvancementPanel } from '@/app/tournament-hub/[tournamentId]/AdvancementPanel'
import { CommissionerSnapshot } from '@/components/core-app/commissioner/CommissionerSnapshot'
import { HubOperations } from '@/components/core-app/commissioner/HubOperations'
import { SleeperRookieBoard } from '@/components/core-app/commissioner/SleeperRookieBoard'
import { SleeperShareCard } from '@/components/core-app/commissioner/SleeperShareCard'
import { RookiePickReview } from '@/components/league-settings/RookiePickReview'
import { ZombieUniverseRenewalPanel } from '@/components/zombie/ZombieUniverseRenewalPanel'
import { missingMessages } from '@/lib/i18n/messages'
import { healthBarFacts, type HealthSnapshotFacts } from '@/lib/league-health/healthMeter'
import { guillotineHealthAlerts } from '@/lib/guillotine/guillotineHealthSignals'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { commissionerOperationsMessages } from '@/lib/core-app/messages/commissionerOperations'
import { commissionerSnapshotMessages } from '@/lib/core-app/messages/commissionerSnapshot'
import { commissionerWords, COMMISSIONER_WORD_KEYS } from '@/lib/core-app/commissionerWords'
import { sleeperBoard } from '@/lib/rookie-order/sleeperBoard'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

/** Common English words our own copy uses. None of them is also a Spanish word. */
const ENGLISH = /\b(the|and|your|you|league|leagues|team|teams|week|weeks|season|seasons|settings|player|players|score|scores|order|roster|rosters|waiver|waivers|trade|trades|trading|before|after|every|only|when|yet|with|without|from|points|game|games|win|wins|bench|list|pick|picks|round|rounds|day|days|hours?|none|yes|open|edit|copy|share|invite|manage|manager|managers|cancel|save|loading|of|to|in|on|is|are|was|not|this|that|by|have|rank|ranks|review|needs?|data|last|first|health|activity|status|current|recorded|chart|image|download|standings|through|period|periods|seats?|level|next|previous|create|preview|changed?|changes|source|view|find|choose|select|unavailable|unknown|unchanged|updated|refresh|sync|synced|completed?|commissioner|available|required|returned|sent|replace|remove|accept|decline|poll|reject|resolve|scheduled|deadlines?|workbook|sheet|rows?|columns?|tab|publish|verified|advance|eliminated?|bubble|confirm|type|earlier|later|same|seed|lost|champion|owned|acquired|away|projected|ready|reset|carry|over)\b/i

/** What stays as it is in Spanish: fixture data, brands, units and the word the commissioner has to type. */
const KEEP = [
  'Zed Quill', 'Ghost Protocol', 'Bo Ketch', 'Ivo Pell', 'Kingdom North', 'Kingdom South', 'AF Commissioner', 'AF Supreme', 'AllFantasy', 'Road to Glory',
  'Google Sheet', 'Sleeper', 'ESPN', 'Yahoo', 'YAHOO', 'Fantrax', 'MFL', 'Devy', 'Campus-to-Canton', 'ADVANCE', 'Max PF', 'Roster 1', 'Roster 2', 'Roster 3', 'Roster 4', 'Roster 5', 'Roster 6',
  'Survivor', 'Zombie', 'Alpha', 'Gamma', 'Commissioner Hub',
]

function shown(root: ParentNode = document.body): string[] {
  const seen: string[] = []
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) { const s = n.textContent?.trim(); if (s) seen.push(s) }
  for (const el of root.querySelectorAll('[aria-label],[placeholder],[alt]')) {
    for (const a of ['aria-label', 'placeholder', 'alt']) { const v = el.getAttribute(a); if (v) seen.push(v) }
  }
  return [...new Set(seen)]
}
const english = (root?: ParentNode) => shown(root).filter((s) => ENGLISH.test(KEEP.reduce((left, keep) => left.split(keep).join(''), s)))

type Answer = unknown | ((init?: RequestInit) => unknown)
let answers: Record<string, Answer> = {}
beforeEach(() => {
  answers = {}
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = Object.keys(answers).find((part) => String(url).includes(part))
    const found = key ? answers[key] : undefined
    const body = typeof found === 'function' ? (found as (i?: RequestInit) => unknown)(init) : found
    const failed = body && typeof body === 'object' && 'refuse' in body
    return { ok: body !== undefined && !failed, status: body === undefined ? 500 : failed ? 409 : 200, json: async () => failed ? { error: (body as { refuse: string }).refuse } : body } as Response
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); lang.language = 'es' })

const openTool = async (panel: 'activity' | 'connected' | 'parity' | 'integrity') => {
  render(<HubOperations leagueId="L1" panel={panel} onUpdated={() => {}} />)
  const details = screen.getByTestId('hub-operations-' + panel) as HTMLDetailsElement
  await act(async () => { details.open = true; fireEvent(details, new Event('toggle')) })
  return details
}

const activity = {
  source: 'Synced manager activity', through: '2026-12-31T00:00:00Z', syncOverdue: false, coverageNote: null, inactivityDays: 7, field: { inPlay: 9, eliminated: 3 },
  policy: { inSeasonDays: 7, offseasonDays: 0 }, canEditPolicy: true, canRecordContact: true,
  rows: [
    { id: 'a', name: 'Zed Quill', state: 'inactive', outstanding: true, followUp: true, last: '2026-12-10', daysSinceLast: 22, activeDays: ['2026-12-10'], activeWeeks: ['2026-12-07'], months: { '2026-12': ['2026-12-10'] }, contact: { by: 'Ivo Pell', at: '2026-12-20T00:00:00Z' } },
    { id: 'b', name: 'Bo Ketch', state: 'active', outstanding: false, last: '2026-12-31', daysSinceLast: 1, activeDays: ['2026-12-30', '2026-12-31'], activeWeeks: ['2026-12-28'], months: {} },
    { id: 'c', name: 'Ivo Pell', state: 'unverified', outstanding: false, last: null, daysSinceLast: null, activeDays: [], activeWeeks: [], months: {} },
    { id: 'd', name: 'Ghost Protocol', state: 'inactive', outstanding: true, last: null, daysSinceLast: null, activeDays: [], activeWeeks: [], months: {} },
  ],
}
const health = {
  score: {
    available: true, score: 41, status: 'at_risk', change: { change: -5, days: 7 },
    summary: 'League health 41/100 (at risk).', why: { activity: [{ text: '3 of 12 managers active.', tone: 'bad' }] },
  },
  measuredHistory: [{ day: '2026-12-20', score: 46 }, { day: '2026-12-31', score: 41 }],
}
const base = { leagueId: 'L1', latestDay: '2027-01-01', decision: null, roto: false, native: false }

describe('the Commissioner Hub’s opening tools in Spanish', () => {
  it('League at a glance: activity, health, the flagged trade and every view of the activity chart', async () => {
    answers = { 'panel=activity': activity, 'health-summary': health }
    render(<CommissionerSnapshot {...base} format="best_ball" decision={{
      id: 'review:trade-flag:1', severity: 'bad', source: 'review', title: 'Zed Quill / Bo Ketch', detail: '', due: null,
      comparison: { amounts: [{ label: 'Zed Quill received', value: 6000 }, { label: 'Bo Ketch received', value: 2000 }], measuredAt: '2026-11-13T00:00:00.000Z' },
    } as never} />)
    await screen.findByText('2 mánagers necesitan seguimiento')
    expect(screen.getByText('En riesgo', { exact: false })).toBeTruthy()
    expect(screen.getByText('3 de 12 mánagers activos.')).toBeTruthy()
    expect(screen.getByText('22 días desde su última acción', { exact: false })).toBeTruthy()
    // Nobody is told "0 days" about a manager with no recorded action.
    expect(screen.getByText('Sin actividad registrada')).toBeTruthy()
    expect(english()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Estado' }))
    expect(english()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Calendario' }))
    fireEvent.click(screen.getAllByRole('button', { name: /^Zed Quill, semana del/ })[0])
    expect(english()).toEqual([])
  })

  it('League at a glance: sync overdue, a paid plan, a failure, and empty cards', async () => {
    answers = { 'panel=activity': { ...activity, syncOverdue: true }, 'health-summary': { score: { available: false, reason: 'This league has never synced, so there is nothing to score yet.' }, measuredHistory: [] } }
    render(<CommissionerSnapshot {...base} balance={null} />)
    await screen.findByText('Sincronización atrasada.')
    await screen.findByText('Esta liga nunca se ha sincronizado, así que aún no hay nada que puntuar.')
    expect(english()).toEqual([])
    cleanup()
    answers = {}
    render(<CommissionerSnapshot {...base} />)
    await screen.findByText('No se pudo cargar la actividad.', { exact: false })
    await screen.findByText('La salud de la liga no está disponible ahora.')
    expect(english()).toEqual([])
  })

  it('elimination and rotisserie leagues', async () => {
    answers = { 'panel=activity': { ...activity, coverageNote: 'Elimination status is unavailable. The Hub is holding inactivity alerts.' }, 'health-summary': health }
    render(<CommissionerSnapshot {...base} format="guillotine" />)
    await screen.findByText('9 siguen en juego')
    await screen.findByText('No hay una línea de corte disponible ahora.')
    expect(english()).toEqual([])
    cleanup()
    const rows = [{ id: '1', name: 'Zed Quill', rank: 1, priorRank: 3, total: 88, scores: [8, 9], gaps: [] }, { id: '2', name: 'Bo Ketch', rank: 2, priorRank: 1, total: 80, scores: [7, 7], gaps: [{ toTie: 2.5, label: 'HR' }] }]
    const categories = [{ id: 'hr', label: 'HR' }, { id: 'sb', label: 'SB' }]
    answers = { rotoGrid: { source: 'native', season: 2026, periods: 1, through: 9, priorPeriod: 8, categories, rows }, 'health-summary': health, 'panel=activity': activity }
    render(<CommissionerSnapshot {...base} roto />)
    await screen.findByText('Sube 2 · Puesto 1')
    expect(english()).toEqual([])
    cleanup()
    answers = { rotoGrid: { source: 'provider', provider: 'yahoo', season: 2026, categories, rows }, 'health-summary': health, 'panel=activity': activity }
    render(<CommissionerSnapshot {...base} roto />)
    await screen.findByText('Temporada 2026 · Clasificación de YAHOO · Totales de la temporada por categoría')
    expect(english()).toEqual([])
  })

  it('the activity calendar', async () => {
    answers = { 'panel=activity': activity }
    const tool = await openTool('activity')
    await screen.findByText(/^Actividad sincronizada de los mánagers/)
    expect(english(tool)).toEqual([])
  })

  it('connected leagues: groups, tasks, Exile Island, prospects and the workbook', async () => {
    const member = { id: 'L2', name: 'Kingdom South', pending: 2, next: '/x', nextDue: '2027-01-05T00:00:00Z', competitionClosed: false }
    answers = {
      'panel=connected': {
        developmentLeague: true, partial: true, tournamentId: null, zombieRenewal: null,
        deadlines: [{ id: 'd1', title: 'Roster data needs a refresh', sourceKey: 'operational:coverage:v1', at: '2027-01-05T00:00:00Z', league: 'Kingdom South', href: '/x' }],
        groups: ['Survivor and Exile Island', 'Tournament leagues', 'Zombie universe', 'Commissioner network', 'Road to Glory workbook'].map((label, i) => ({
          key: ['survivor', 'tournament', 'zombie', 'network', 'workbook'][i], label, members: [member, { ...member, id: 'L3', name: null, next: null, nextDue: null, competitionClosed: i === 0 }],
        })),
        queue: [
          { id: 'q1', leagueId: 'L2', league: 'Kingdom South', title: 'League dues unpaid', sourceKey: 'operational:dues:v1', href: '/x', canComplete: true },
          { id: 'q2', leagueId: 'L2', league: 'Kingdom South', title: '3 trade or waiver decisions', href: '/x' },
          { id: 'q3', leagueId: 'L2', league: 'Kingdom South', title: 'Trade flag needs review', href: '/x' },
        ],
        specialty: {
          exile: { leagueId: 'L2', week: 9, tokens: 3, resolved: true, ready: true, moves: [{ name: 'Zed Quill', week: 4, move: 'Sent to Exile Island' }, { name: 'Bo Ketch', week: null, move: 'Returned to the main island' }] },
          prospects: [{ id: 'p1', kind: 'devy', playerName: 'Ivo Pell', year: 2028, writable: true, leagueId: 'L2' }],
          developmentLeagues: [{ leagueId: 'L2', kind: 'Campus-to-Canton', season: 2026 }],
        },
        canEditWorkbook: true, workbook: 'sheet-1234567', workbookLastReadAt: '2027-01-01T00:00:00Z', workbookLayout: { tab: 'Commissioner Hub', firstRow: 2, columns: 'ABCD', rowCount: 200, sourcePlatform: '' },
      },
      'panel=workbookPublication': { available: true, enabled: true, authorized: false, lastPublishedAt: '2027-01-01T00:00:00Z' },
      'panel=workbook': { readAt: '2027-01-01T00:00:00Z', mappedRows: 4, omittedRows: 2, tab: 'Hoja', rows: [{ leagueId: 'L2', leagueName: 'Kingdom South', title: 'Zed Quill', value: '9-4', updated: '2026-12-30' }] },
    }
    const tool = await openTool('connected')
    await screen.findByText('Publicar', { exact: false, selector: 'summary' })
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar la hoja', hidden: true }))
    await screen.findByText(/Zed Quill · 9-4/)
    expect(screen.getByText('Kingdom South · Cuotas de la liga sin pagar')).toBeTruthy()
    expect(screen.getByText('Actualiza los datos de las plantillas')).toBeTruthy()
    expect(english(tool)).toEqual([])
  })

  it('a commissioner’s own network name is never translated', async () => {
    const member = { id: 'L2', name: 'Kingdom South', pending: 0, next: null, nextDue: null }
    answers = { 'panel=connected': { deadlines: [], queue: [], groups: [{ key: 'network', label: 'Tournament leagues', members: [member, member] }], specialty: null, partial: false } }
    await openTool('connected')
    expect(await screen.findByText('Tournament leagues')).toBeTruthy()
  })

  it('competitive balance: a recommendation, a scoring proposal, a vote and the position replay', async () => {
    const parity = {
      supported: true, canDecide: true, decision: null,
      recommendation: { id: 'r1', targetSeason: 2027, weeks: 12, evidenceSeason: 2026, headGap: 9, medianGap: 5 },
      providerAdvice: { provider: 'yahoo', season: 2026, weeks: 12, headGap: 9, medianGap: 5 },
      scoringReplay: {
        id: 's1', label: 'Change Passing TD from 4 to 6 points', targetSeason: 2027, evidenceSeason: 2026, weeks: 12, beforeSpread: 50, afterSpread: 40, rule: { kind: 'weight' }, changedResults: 3, games: 70,
        choices: [{ id: 's1', label: 'Change Passing TD from 4 to 6 points' }, { id: 's2', label: 'TE reception bonus from 1× to 1.5×' }, { id: 's3', label: 'Remove HR from roto scoring' }, { id: 's4', label: 'Replace HR with SB in roto scoring' }],
        changedGames: [{ week: 3, homeName: 'Zed Quill', awayName: 'Bo Ketch', before: [90, 88], after: [91, 92] }],
        teams: [{ team: 1, name: 'Zed Quill', before: 3, after: 1, change: 5 }, { team: 2, name: 'Bo Ketch', before: 1, after: 2, change: -4 }],
      },
    }
    answers = {
      'panel=parity': parity,
      'panel=positionReplay': { weeks: 12, season: 2026, adjustment: 10, mode: 'elimination', options: [{ position: 'TE', matchup: { before: 50, after: 45, changed: 4 }, possibleBottomChanges: [3, 7], teams: [{ id: 1, name: 'Zed Quill', before: 2, after: 1, points: 12 }] }] },
    }
    const tool = await openTool('parity')
    await waitFor(() => expect(tool.querySelectorAll('h4').length).toBeGreaterThan(1))
    await act(async () => { fireEvent.submit(tool.querySelector('form')!) })
    await screen.findByText(/Zed Quill · .*\+12/)
    expect(english(tool)).toEqual([])
    cleanup()
    for (const state of ['waiting', 'poll', 'declined', 'applied', 'expired']) {
      answers = { 'panel=parity': { supported: false, canDecide: true, decision: { id: 'd', state, label: 'League median game', pollClosesAt: '2027-01-01T00:00:00Z', canRecover: state === 'expired' } } }
      const again = await openTool('parity')
      await waitFor(() => expect(again.querySelector('.af-ch-signal')).toBeTruthy())
      expect(english(again)).toEqual([])
      cleanup()
    }
  })

  it('transaction patterns, a scan and the older Yahoo trades', async () => {
    answers = {
      'panel=integrity': { supported: true, lastScanAt: '2026-12-31T00:00:00Z', yahooArchive: true, coverage: { collusion: { status: 'scanned' }, tanking: { status: 'never_scanned' } } },
      'commissioner-operations': (init?: RequestInit) => String(init?.body).includes('yahooArchive')
        ? { priced: 3, alreadyReviewed: 1, unverified: 2, unpriced: 0, failed: 1, next: null }
        : { supported: true, transfers: 2, releasesAndClaims: 5, written: 1, valued: 4, valuationUnavailable: true },
    }
    const tool = await openTool('integrity')
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Revisar movimientos' })) })
    await act(async () => { fireEvent.submit(tool.querySelector('form')!) })
    await waitFor(() => expect(tool.querySelectorAll('[role="status"]').length).toBeGreaterThan(1))
    expect(english(tool)).toEqual([])
  })

  it('a refusal from the server is in Spanish too', async () => {
    answers = {
      'panel=integrity': { supported: true, coverage: null },
      'commissioner-operations': { refuse: 'The head commissioner hasn’t given you trades and league setup permission in this league.' },
    }
    await openTool('integrity')
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Revisar movimientos' })) })
    expect(await screen.findByText('El comisionado principal no te ha dado permiso de intercambios y configuración de la liga en esta liga.')).toBeTruthy()
  })

  it('🛑 the checks can fail: in English the same screens are full of English', async () => {
    lang.language = 'en'
    answers = { 'panel=activity': activity, 'health-summary': health }
    render(<CommissionerSnapshot {...base} />)
    await screen.findByText('2 managers need follow-up')
    expect(english().length).toBeGreaterThan(15)
  })
})

describe('the format screens in Spanish', () => {
  it('the tournament cut, with every warning, and the word to type stays ADVANCE', async () => {
    const line = (displayName: string, conferenceRank: number) => ({ displayName, conferenceRank, leagueName: 'Kingdom North', wins: 8, losses: 5, pointsFor: 1500 })
    const messages = [
      'Alpha advances nobody — check the settings before running this.', 'Alpha advances 8 from a field of 8 — nobody would be eliminated.', 'Alpha has no scored managers, so there is nothing to rank.',
      '1 manager has no matching team, so they have no record. Running now eliminates them for a missing link rather than a lost season — link them first.',
      '3 managers have no matching team, so they have no record. Running now eliminates them for a missing link rather than a lost season — link them first.',
      'This round has already been advanced. Running it again re-stamps every status.', 'The stalest league last synced 30 hours ago. Re-sync before cutting anybody on these numbers.',
    ]
    answers = { 'run-advancement': (init?: RequestInit) => init?.method === 'POST' ? { qualified: 8, eliminated: 1 } : {
      signature: 's', roundNumber: 2, totalAdvancing: 8, totalEliminated: 1,
      blockers: messages.map((message, i) => ({ code: 'c' + i, severity: i === 6 ? 'warning' : 'blocker', message })),
      conferences: [{ conferenceId: 'c', conferenceName: 'Alpha', advancing: 8, fieldSize: 9, bubble: 2, lastIn: [line('Zed Quill', 8)], firstOut: [line('Bo Ketch', 9)] }],
    } }
    render(<AdvancementPanel tournamentId="t" />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ver el corte antes de hacerlo' })) })
    expect(english()).toEqual([])
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box)
    const run = screen.getByRole('button', { name: 'Avanzan 8, se eliminan 1' }) as HTMLButtonElement
    expect(run.disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText('ADVANCE'), { target: { value: 'ADVANCE' } })
    await act(async () => { fireEvent.click(run) })
    expect(await screen.findByText('Listo: 8 avanzaron y 1 quedó eliminado. No se creó nada en ninguna plataforma.')).toBeTruthy()
    expect(english()).toEqual([])
  })

  it('Zombie season renewal: the preview, the placement editor and the finished season', async () => {
    const pools = [{ leagueId: 'L1', name: 'Kingdom North', levelId: 'a', seats: 8 }]
    const placed = (displayName: string, movement: string, faabRule: string) => ({ userId: displayName, rosterId: displayName, displayName, destinationLeagueId: 'L1', destinationLevelId: 'a', slot: 1, movement, nextFaab: 100, faabRule })
    answers = {
      'editor=1': { completed: false, managers: [{ userId: 'u1', displayName: 'Zed Quill', leagueId: 'L1', levelId: 'a', mustStartGamma: true }], entryLevelId: 'a', pools, levels: [{ id: 'a', name: 'Alpha', maxLeagues: 2 }], savedProposal: { version: 1 }, recordedMovementCount: 2 },
      '/renew': (init?: RequestInit) => init?.method === 'POST' ? { nextSeason: 2027, leagues: [{ previousLeagueId: 'L1', leagueId: 'L9', draftId: 'd' }] }
        : { completed: false, season: 2026, nextSeason: 2027, previewHash: 'h', pools, openSeats: 5, assignments: [placed('Zed Quill', 'promotion', 'carry_over'), placed('Bo Ketch', 'relegation', 'reset'), placed('Ivo Pell', 'watch', 'reset')] },
    }
    render(<ZombieUniverseRenewalPanel universeId="u" season={2026} />)
    expect(english()).toEqual([])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Editar ubicaciones y plazas' })) })
    await screen.findByText('3. Explica tu plan y mira cómo queda')
    expect(english()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar el editor de ubicaciones' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Ver la próxima temporada' })) })
    expect(english()).toEqual([])
    fireEvent.click(screen.getByRole('checkbox'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Crear la temporada 2027' })) })
    await screen.findByText('La temporada 2027 está lista.')
    expect(english()).toEqual([])
  })

  const rookies = () => ({
    league: { name: 'Kingdom North', season: '2026', total_rosters: 6, settings: { playoff_teams: 4, type: 2 } }, users: [],
    rosters: [1, 2, 3, 4, 5, 6].map((id) => ({ roster_id: id, owner_id: 'now' as string | null, settings: { wins: 10 - id, losses: id, ties: 0, fpts: 500 + id, ppts: 800, ppts_decimal: 10 - id } })),
    games: [{ r: 1, t1: 1, t2: 4, w: 4 }, { r: 1, t1: 2, t2: 3, w: null as number | null }, { r: 2, t1: null as number | null, t2: null as number | null, w: null as number | null, p: 1 }],
  })
  const review = (row: unknown) => row as Parameters<typeof RookiePickReview>[0]['review']

  it('the Sleeper rookie order and its reports', async () => {
    const x = rookies()
    const before = x.rosters.map((r, i) => ({ ...r, owner_id: i % 2 ? 'now' : 'old', settings: { ...r.settings, ppts: 700 + i * 60, wins: r.settings.wins - (i % 3) } }))
    const live = sleeperBoard({ ...x, history: { rosters: before, slots: { 1: 6, 2: 5, 3: 2 } }, trades: [{ season: 2027, round: 1, roster_id: 6, owner_id: 2 }] })
    const pendingFinal = { ...x, games: [x.games[0], { ...x.games[1], w: 2 }, x.games[2]] }
    const boards = [live, sleeperBoard({ ...pendingFinal, trades: null }), sleeperBoard({ ...x, config: { nonPlayoff: 'reverse_points_for', playoff: 'finish_then_seed', withinRound: 'reverse_points_for' } as never })]
    for (const board of boards) {
      answers = { 'rookie-draft-order': board }
      render(<SleeperRookieBoard id="L1" initial={board} asOf="1/1/2027" />)
      await screen.findByText(/^Actualizado:/)
      expect(english()).toEqual([])
      cleanup()
    }
  })

  it('a board that is not ready says why, in Spanish', async () => {
    for (const refuse of ['Waiting for complete standings.', 'This league uses a custom draft order. Check the commissioner’s draft settings.', 'Anything else']) {
      answers = { 'rookie-draft-order': { refuse } }
      render(<SleeperRookieBoard id="L1" />)
      await screen.findByText(/Faltan?|orden de draft propio|No se pudo actualizar desde Sleeper/)
      expect(english()).toEqual([])
      cleanup()
    }
  })

  it('sharing the final order: the screen is Spanish, the post for the league chat stays as it was made', async () => {
    const share = { season: 2026, url: 'https://sleeper.com/x', announcement: 'KINGDOM NORTH 2027', graphic: '<svg/>', shared: false, reminders: true, canManage: true }
    for (const now of [share, { ...share, shared: true }, { ...share, reminders: false }]) {
      answers = { 'rookie-draft-order': { shared: !now.shared } }
      render(<SleeperShareCard id="L1" share={now} onChange={() => {}} />)
      fireEvent.click(screen.getByRole('button', { name: 'Ver el anuncio y la imagen' }))
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^(Marcar como compartido|Deshacer la confirmación)$/ })) })
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copiar anuncio' })) })
      expect(english()).toEqual([])
      cleanup()
    }
  })

  it('my picks in every round', () => {
    const teams = [{ id: '1', name: 'Zed Quill', pending: false }, { id: '2', name: 'Bo Ketch', pending: true }, { id: '3', name: 'Ivo Pell', pending: true }]
    const rows = { teams, rounds: 3, format: 'linear', viewer: '1', finalists: ['2', '3'], baseline: ['2', '1', '3'], trades: [{ round: 1, original: '2', owner: '1' }, { round: 2, original: '1', owner: '3' }], warning: 'Projected ownership reflects recorded trades. Conditional picks settle when the room opens.' }
    for (const row of [rows, { ...rows, trades: null, warning: 'See the draft room for settled trades or forfeitures.' }, { ...rows, format: 'snake' }, { ...rows, format: 'auction' }]) {
      render(<RookiePickReview review={review(row)} />)
      const champion = screen.queryByLabelText('Resultado de la final')
      if (champion) fireEvent.change(champion, { target: { value: '2' } })
      expect(english()).toEqual([])
      cleanup()
    }
  })
})

describe('the sentences behind the League health score', () => {
  const snap = (over: Partial<HealthSnapshotFacts> = {}): HealthSnapshotFacts => ({
    teamCount: 12, metrics: { activeManagers: 10, inactiveTeams: 2, lineupSubmissionRate: 0.83, tradeActivity: 1, waiverActivity: 14, chatMessagesLast7Days: 1, pirateActiveTeams: 3 } as never,
    participation: { activeManagers: 11, totalManagers: 12 }, scoreInputs: { waiverType: 'FAAB', tradeReviewProcess: 'none', abandonedTeams: 1, disputeCount: 2, unresolvedDisputes: 1, departureSignals: 1 } as never, ...over,
  })
  const untranslated = (lines: string[]) => lines.filter((line) => hubText('es', line) === line || ENGLISH.test(hubText('es', line)))

  it('every fact has its Spanish', () => {
    const quiet = snap({ metrics: { ...snap().metrics, activeManagers: 0, inactiveTeams: 0, lineupSubmissionRate: 0.97, tradeActivity: 3, waiverActivity: 1, chatMessagesLast7Days: 40 },
      scoreInputs: { waiverType: 'rolling', tradeReviewProcess: 'commissioner', abandonedTeams: 0, disputeCount: 0, unresolvedDisputes: 0, departureSignals: 3, managersMeasured: 0 } as never })
    const busy = snap({ scoreInputs: { ...snap().scoreInputs!, abandonedTeams: 3, disputeCount: 1, unresolvedDisputes: 2, managersMeasured: 12 } })
    const all = snap({ metrics: { ...snap().metrics, activeManagers: 12, inactiveTeams: 0 } })
    const facts = [snap(), quiet, busy, all].flatMap((s) => Object.values(healthBarFacts(s)).flat()).map((fact) => fact!.text)
    expect(facts.length).toBeGreaterThan(30)
    expect(untranslated(facts)).toEqual([])
  })

  it('a Guilly league’s chop alerts, and why there is no score', () => {
    const alerts = [1, 4].flatMap((n) => guillotineHealthAlerts('L1', { tiebreak: { week: 5, deadline: '2027-01-02T00:00:00Z' }, stuckChopWeek: 4, pendingFaabPayouts: n, choppedTeamsHoldingPlayers: n }))
    expect(untranslated(alerts.flatMap((a) => [a.text, a.detail]))).toEqual([])
    expect(untranslated([
      'This league is not playing right now, so there is no activity to score. The score comes back when its season starts.', 'Not enough data to score this league yet.',
      'This league has never synced, so there is nothing to score yet.', 'There isn’t enough roster and activity data to score this league yet.',
      'Not scored: AllFantasy last read this league 9 days ago, and a score built on that data would call every quiet manager inactive. Re-sync it to score the league.',
      'Read from this league’s rosters, lineups and moves.', 'Based on your last Sleeper sync, 2 hours ago.', 'Based on your last Sleeper sync, just now.', 'Based on what we have synced from the host.',
      '1 empty starter', '3 empty starters', 'No roster move in 1 day', 'No roster move in 9 days', 'Slowing down', 'Inactive',
    ])).toEqual([])
  })
})

describe('the words files', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\\'/g, "'")
  const folder = (path: string) => readdirSync(join(process.cwd(), path)).filter((f) => /\.tsx?$/.test(f)).map((f) => `${path}/${f}`)
  const SCREENS = [
    'app/tournament-hub/[tournamentId]/AdvancementPanel.tsx', 'components/zombie/ZombieRenewalVisuals.tsx', 'components/zombie/ZombieUniverseRenewalPanel.tsx', 'components/zombie/ZombieUniverseAllocationEditor.tsx',
    'components/core-app/commissioner/SleeperShareCard.tsx', 'components/core-app/commissioner/SleeperRookieBoard.tsx', 'components/league-settings/RookiePickReview.tsx',
  ]

  it('both catalogs are complete', () => {
    expect(missingMessages(commissionerSnapshotMessages, 'es')).toEqual([])
    expect(missingMessages(commissionerOperationsMessages, 'es')).toEqual([])
    expect(COMMISSIONER_WORD_KEYS.filter((key) => !commissionerWords('es', key).trim())).toEqual([])
  })

  it('every literal those screens look up has a translation', () => {
    const literals = SCREENS.flatMap((path) => [...read(path).matchAll(/\bw\('((?:[^'\n]|'(?=[a-z]))+)'\)/g)].map((m) => m[1]))
    expect(literals.length).toBeGreaterThan(70)
    expect(literals.filter((s) => !COMMISSIONER_WORD_KEYS.includes(s) && commissionerWords('es', s) === s)).toEqual([])
  })

  it('🛑 every English key is written in the code it came from, so a reworded sentence cannot lose its Spanish', () => {
    const code = [
      ...SCREENS, ...folder('lib/core-app/commissioner'), ...folder('lib/rookie-order'), 'lib/league/commissionerAccess.ts', 'lib/tournament/advancementPreview.ts',
      'app/api/leagues/[leagueId]/commissioner-operations/handler.ts', 'app/api/tournament/[tournamentId]/run-advancement/route.ts', 'app/api/zombie-universe/[universeId]/renew/route.ts',
      'app/api/zombie/league/[leagueId]/renew/route.ts', 'app/api/commissioner/leagues/[leagueId]/rookie-draft-order/sleeper/route.ts',
    ].map(read).join('\n')
    // Put together from parts in sleeperBoard.ts, and checked above by rendering a real board.
    const built = ['Elimination round, then seed', 'Elimination round, then Max PF', 'Elimination round, then points scored', 'Returning manager']
    expect(COMMISSIONER_WORD_KEYS.filter((key) => !built.includes(key) && !code.includes(key))).toEqual([])
  })

  it('English and unknown text come back unchanged', () => {
    expect(commissionerWords('en', 'Run the cut')).toBe('Run the cut')
    expect(commissionerWords('es', 'Zed Quill')).toBe('Zed Quill')
    expect(commissionerWords(null, 'Run the cut')).toBe('Run the cut')
  })
})
