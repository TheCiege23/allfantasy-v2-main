// @vitest-environment jsdom
/** `/lineup-alerts`, where a lineup-alert ad lands, and the way on from League Health for other platforms. */
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ session: null as unknown, lang: 'en' as 'en' | 'es', refusing: false }))
vi.mock('@/lib/landing/get-home-initial-session', () => ({ getHomeInitialSession: async () => mocks.session }))
vi.mock('@/lib/league-import/fantrax/accessHold', () => ({ isFantraxRefusingLeagues: async () => mocks.refusing }))
vi.mock('@/lib/league-report/language', () => ({ reportLanguage: async () => mocks.lang }))

import LineupAlertsPage, { generateMetadata } from '@/app/lineup-alerts/page'
import { LineupAlertsPitch } from '@/components/landing/LineupAlertsPitch'
import { injuryCoverageFor } from '@/lib/injuries/injuryReadPort'
import { getLandingCopy } from '@/lib/i18n/landing-copy'
import { getImportPlatforms } from '@/lib/league-import/provider-ui-config'

type Props = Parameters<typeof LineupAlertsPitch>[0]
const show = (props: Partial<Props> = {}) =>
  new DOMParser().parseFromString(
    renderToStaticMarkup(<LineupAlertsPitch lang="en" signedIn={false} fantraxRefusing={false} now={new Date('2027-01-02T12:00:00Z')} {...props} />),
    'text/html',
  )
const row = (doc: Document, sport: string) => doc.querySelector(`[data-sport="${sport}"] dd`)?.textContent ?? ''

beforeEach(() => {
  mocks.session = null
  mocks.lang = 'en'
  mocks.refusing = false
})

describe('one promise, one button', () => {
  it.each(['en', 'es'] as const)('%s: one filled button, to sign-up, and a labelled example', (lang) => {
    const doc = show({ lang })
    const buttons = [...doc.querySelectorAll('.af-btn')]
    expect(buttons).toHaveLength(1)
    expect(buttons[0]!.getAttribute('href')).toBe('/signup?from=alerts')
    expect(doc.querySelectorAll('h1')).toHaveLength(1)
    expect(doc.body.textContent).toContain(getLandingCopy(lang, null).hero.exampleLabel)
    expect(doc.body.textContent).not.toMatch(/\bAI\b|\bIA\b/)
  })

  it('a member goes to their players, not to sign-up', () => {
    const doc = show({ signedIn: true })
    expect(doc.querySelector('[data-testid="lineup-alerts-primary"]')!.getAttribute('href')).toBe('/core/players')
    expect(doc.body.innerHTML).not.toContain('/signup')
  })
})

describe('the list is what works today', () => {
  it('names every sport we can answer for and no other', () => {
    const doc = show()
    const listed = [...doc.querySelectorAll('[data-sport]')].map((r) => r.getAttribute('data-sport')!)
    const all = getLandingCopy('en', null).hero.sports.map((s) => s.code)
    expect([...listed].sort()).toEqual(all.filter((s) => injuryCoverageFor(s).covered).sort())
    for (const sport of listed) expect(row(doc, sport), sport).toContain('AllFantasy')
  })

  it('leaves Fantrax out while it refuses us, and brings it back by itself', () => {
    const fantrax = getImportPlatforms().find((p) => p.provider === 'fantrax' && p.status === 'live')
    const names = (refusing: boolean) => show({ fantraxRefusing: refusing }).querySelector('.af-la-where')!.textContent!
    expect(names(true)).not.toContain('Fantrax')
    if (fantrax) expect(names(false)).toContain('Fantrax')
  })
})

describe('the page itself', () => {
  const render = async () => renderToStaticMarkup(await LineupAlertsPage({ searchParams: Promise.resolve({}) }))

  it('stays out of search, and says in a link preview what the page says', async () => {
    const meta = await generateMetadata({ searchParams: Promise.resolve({}) })
    expect(meta.robots).toMatchObject({ index: false })
    expect(await render()).toContain(String(meta.openGraph?.title))
  })

  it('asks Fantrax’s last answer before naming it', async () => {
    mocks.refusing = true
    expect(await render()).not.toContain('Fantrax')
  })
})
