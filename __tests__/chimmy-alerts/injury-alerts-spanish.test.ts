import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { digestCopy, DIGEST_BODY_MAX, fanOutCopy, type FanOutAlert, type FanOutLeague } from '@/lib/chimmy-alerts/injuryFanOutCopy'
import { FINAL_CALL_SMS_MAX, finalCallSms } from '@/lib/chimmy-alerts/finalCallSms'
import { injuryAlertMessages } from '@/lib/chimmy-alerts/injuryAlertMessages'
import { missingMessages } from '@/lib/i18n/messages'
import { renderInjuryEmail } from '@/lib/notifications/injuryEmail'

/** Chimmy's injury alerts for a manager who reads AllFantasy in Spanish: the bell, the phone, the text and the email. */

const alert = (leagueId: string, player: string, over: Record<string, unknown> = {}): FanOutAlert => ({
  title: `${player} is Out and still starting`,
  message: `${player} is listed Out in ${leagueId}.`,
  leagueId,
  urgencySignal: 90,
  metadata: { playerName: player, designation: 'Out', minutesToLock: 45, leagueName: leagueId, ...over },
})
const league = (leagueName: string, over: Partial<FanOutLeague> = {}): FanOutLeague => ({ leagueId: leagueName, leagueName, startName: null, fixHref: null, fixLabel: null, ...over })
/** Words only English has; a designation that slipped through untranslated is one of them. */
const ENGLISH = /(?<!\p{L})(is|the|out|doubtful|questionable|listed|inactive|starting|starter|start|league|leagues|bench|add|free agent|check|lock|minutes|fix|your|and|more|final call|open|needs?|look)(?!\p{L})/iu

describe('one injured player', () => {
  it.each([
    [{}, 'Tank Dell figura como «Fuera»', 'faltan 45 minutos para el cierre'],
    [{ designation: 'Doubtful', minutesToLock: 1 }, 'Tank Dell figura como «Poco probable»', 'falta 1 minuto para el cierre'],
    [{ designation: 'Questionable', minutesToLock: null }, 'Tank Dell figura como «Dudoso»', ''],
    [{ inactive: true }, 'Tank Dell está inactivo', 'fue declarado inactivo'],
    [{ designation: null }, 'Tank Dell figura como «en duda»', ''],
  ])('%j states the designation and never upgrades it', (over, start, inBody) => {
    const c = fanOutCopy([alert('Los Lobos', 'Tank Dell', over)], [league('Los Lobos', { startName: 'Nico Collins' })], 'es')
    expect(c.title.startsWith(start)).toBe(true)
    expect(c.title).toMatch(/ y sigue de titular$/)
    expect(c.body).toContain(inBody)
    expect(c.body).toContain('Los Lobos: alinea a Nico Collins.')
    expect(`${c.title} ${c.body}`).not.toMatch(ENGLISH)
  })

  it('every way a league can be fixed, or not', () => {
    const group = ['A', 'B', 'C', 'D'].map((x) => alert(`Liga ${x}`, 'Tank Dell', { stale: x === 'D' }))
    const c = fanOutCopy(group, [
      league('Liga A', { startName: 'Nico Collins' }), league('Liga B', { freeAgent: { name: 'Demario Douglas', projectedPoints: 8.42 } }), league('Liga C', { claimHref: 'https://x' }), league('Liga D'),
    ], 'es')
    expect(c.title).toBe('Tank Dell figura como «Fuera»: sigue de titular en 4 de tus ligas')
    expect(c.body).toContain('añade a Demario Douglas (8.4 pts proyectados), es agente libre.')
    expect(c.body).toContain('Liga C: nadie de tu banca puede entrar; revisa los agentes libres.')
    expect(c.body).toContain('Liga D: nadie de tu banca puede entrar por él.')
    expect(c.body).toMatch(/Este estado no se ha actualizado hace poco/)
    expect(`${c.title} ${c.body}`).not.toMatch(ENGLISH)
    expect(c.body).not.toMatch(/waiver/i)
  })

  it('when the leagues could not be read, it still says where he starts', () => {
    const one = fanOutCopy([alert('Los Lobos', 'Tank Dell')], [], 'es')
    expect(one.body).toContain('Está en tu alineación titular en Los Lobos.')
    const three = fanOutCopy(['A', 'B', 'C'].map((x) => alert(x, 'Tank Dell')), [], 'es')
    expect(three.body).toContain('También es titular en otras 2 de tus ligas.')
    expect(`${one.body} ${three.body}`).not.toMatch(ENGLISH)
  })

  it('[control] English is what it was, with no language and with "en"', () => {
    const args = [[alert('Los Lobos', 'Tank Dell')], [league('Los Lobos', { startName: 'Nico Collins' })]] as const
    expect(fanOutCopy(...args)).toEqual({ title: 'Tank Dell is Out and still starting', body: 'Tank Dell is listed Out, 45 minutes to lock. Los Lobos: start Nico Collins.' })
    expect(fanOutCopy(...args, 'en')).toEqual(fanOutCopy(...args))
    expect(`${fanOutCopy(...args).title}`).toMatch(ENGLISH)
  })
})

describe('the game-day digest', () => {
  it('names each player, his status and the leagues, within the lock-screen length', () => {
    const groups = [
      ['A', 'B', 'C', 'D', 'E'].map((x) => alert(`Liga ${x}`, 'Josh Allen', { inactive: true })), [alert('Los Lobos', 'Travis Kelce')], [alert('Xolos', 'Tank Dell', { designation: 'Doubtful' })],
    ]
    const c = digestCopy(groups, 'es')
    expect(c.title).toBe('3 de tus titulares están en duda: corrige 7 alineaciones')
    expect(c.body).toContain('Josh Allen (inactivo): Liga A, Liga B, Liga C y 2 más.')
    expect(c.body).toContain('Tank Dell (Poco probable): Xolos.')
    expect(`${c.title} ${c.body}`).not.toMatch(ENGLISH)
    expect(digestCopy(groups.slice(0, 2), 'es').title).toBe('2 de tus titulares no juegan: corrige 6 alineaciones')
    const long = digestCopy(Array.from({ length: 12 }, (_, i) => [alert(`Una liga con un nombre bastante largo ${i}`, `Jugador ${i}`)]), 'es')
    expect(long.body.length).toBeLessThanOrEqual(DIGEST_BODY_MAX + 2)
  })
})

describe('the final-call text', () => {
  const URL = 'https://www.allfantasy.ai/core/my-team?league=abc123&utm_source=injury_sms'
  /** The basic SMS alphabet, as far as our Spanish goes: any other character more than doubles the cost of the text. */
  const BASIC = /^[A-Za-z0-9ñÑ @$!"#%&'()*+,\-./:;<=>?_\r\n]*$/
  const copy = (n: number) =>
    fanOutCopy(Array.from({ length: n }, (_, i) => alert(`Liga Ñandú ${i}`, 'Tank Dell')), Array.from({ length: n }, (_, i) => league(`Liga Ñandú ${i}`, { freeAgent: { name: 'José Ramírez', projectedPoints: 9 } })), 'es')

  it.each([1, 2, 5])('%i league(s): no accents to pay for, the whole link, and within the limit', (n) => {
    const text = finalCallSms(copy(n), URL, 'es')
    expect(text).toMatch(/^Ultimo aviso: Tank Dell figura como "Fuera"/)
    expect(text).toMatch(BASIC)
    expect(text).toContain('Ñandú'.normalize('NFD').replace(/[\u0301]/g, '').normalize('NFC'))
    expect(text.endsWith(` Corregir: ${URL}`)).toBe(true)
    expect(text.length).toBeLessThanOrEqual(FINAL_CALL_SMS_MAX)
    expect(text.replace(URL, '')).not.toMatch(ENGLISH)
  })
  it('[control] the English text keeps its own punctuation', () => {
    expect(finalCallSms({ title: 'Tank Dell is out.', body: 'José: start him…' }, URL)).toBe(`Final call: Tank Dell is out. José: start him… Fix: ${URL}`)
  })
})

describe('the email', () => {
  const NAMES = /Tank Dell|Travis Kelce|Los Lobos|Xolos|AllFantasy/g
  let words = ''
  beforeEach(() => { words = '' })
  it.each([1, 2])('%i starter(s): subject, headings and links', (n) => {
    const players = ['Tank Dell', 'Travis Kelce'].slice(0, n)
    const alerts = players.map((p, i) => {
      const c = fanOutCopy([alert('Los Lobos', p)], [league('Los Lobos')], 'es')
      return { title: c.title, message: c.body, leagueName: 'Los Lobos', fixLinks: i ? [] : [{ leagueName: 'Los Lobos', href: '/core/my-team' }] }
    })
    const email = renderInjuryEmail({ alerts, baseUrl: 'https://www.allfantasy.ai', language: 'es' })!
    expect(email.subject).toBe(n === 1 ? alerts[0]!.title : '2 titulares por revisar antes de que empiecen los partidos')
    expect(email.html).toContain('Corregir tu alineación en Los Lobos')
    const doc = new DOMParser().parseFromString(email.html, 'text/html')
    doc.querySelectorAll('style, title').forEach((e) => e.remove())
    words = (doc.body.textContent ?? '').replace(NAMES, ' ')
    expect(words).toMatch(/Alerta de lesión/)
    expect(words.split(/\n+/).map((l) => l.trim()).filter((l) => ENGLISH.test(l))).toEqual([])
  })
  it('with no link to give, it opens the lineups', () => {
    const email = renderInjuryEmail({ alerts: [{ title: 'x', message: 'y' }], baseUrl: 'https://www.allfantasy.ai', language: 'es' })!
    expect(email.html).toContain('Ver tus alineaciones')
  })
})

it('every line has its Spanish', () => {
  expect(missingMessages(injuryAlertMessages, 'es')).toEqual([])
})
