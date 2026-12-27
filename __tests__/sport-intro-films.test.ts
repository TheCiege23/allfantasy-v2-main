import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import { resolveSportLeagueIntro } from '@/lib/league-media/sportLeagueIntros'

const root = (file: string) => path.join(process.cwd(), file)
const publicFile = (url: string) => root(`public${decodeURIComponent(url)}`)
const print = (url: string) => createHash('sha256').update(readFileSync(publicFile(url))).digest('hex')

/** Every word on screen goes through headline(), line() or label(). */
function wordsOf(film: 'hockey' | 'soccer' | 'basketball' | 'baseball' | 'football'): string {
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  return [...page.matchAll(/\b(?:headline|line|label)\('([^']+)'/g)].map((m) => m[1]).join(' | ')
}

// It opened on an MLB logo, and its robot wore Nike marks. It played at all three baseball addresses.
const OLD_BASEBALL_CLIP = 'c15dd8d40778737bf0ae615629858aa47c2cb246dcdc18289b178c5d54b767eb'

describe.each([
  // The last column is the film each address used to play: real players' names, invented stats, league and sponsor marks.
  ['hockey', 'NHL', '/media/league-intros/sports/Hockey.mp4', 'b7fe962ae31bf4117839a880982aaf3930e6fe8ddac0af6130357dd9fd1922b2'],
  ['soccer', 'SOCCER', '/media/league-intros/sports/Soccer.mp4', 'e16840134990b4bcbd2c9e78dd48a5775e9fac6fad9dbf32aaabad4de48cd2d3'],
  ['basketball', 'NBA', '/media/create-league/sports/videos/Basketball.mp4', '5d269c558da8c52dbdd7f8683a34993ab1341ef9cc0a605ae5cf7d13e5f9e915'],
  ['baseball', 'MLB', '/media/league-intros/sports/Baseball.mp4', OLD_BASEBALL_CLIP],
  ['football', 'NFL', '/media/league-intros/sports/Football.mp4', '4510d689c62cfad60252a7a6e5fd3c7ab2056c009ca3617503053e7973be3674'],
] as const)('the %s film', (film, sport, url, old) => {
  const poster = `/media/league-intros/${film}-poster.jpg`
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  const words = wordsOf(film)

  it('plays at the address every league already stores, with a still of its own', () => {
    expect(resolveSportLeagueIntro({ sport, conceptKey: 'redraft' })).toMatchObject({ video: url, poster })
    expect(print(url)).not.toBe(old)
  })

  it('ships at a sensible size', () => {
    for (const file of [url, poster]) {
      const { size } = statSync(publicFile(file))
      expect(size).toBeGreaterThan(20_000)
      expect(size).toBeLessThan(6_000_000)
    }
  })

  it('says which sport it is, and that there is a draft and a title', () => {
    expect(words).toContain(`Welcome to your | ${film.toUpperCase()} | LEAGUE`)
    expect(words).toContain('DRAFT | YOUR TEAM | Real players, your roster')
    expect(words).toContain('CHASE | THE TITLE')
  })

  it('names no player, league, sponsor, web address or "AI", and gives no number', () => {
    expect(words).not.toMatch(/mcdavid|mackinnon|haaland|bruyne|\bNHL\b|\bNBA\b|\bMLB\b|\bNCAA|major league|world series|premier|draftkings|fanduel|adidas|nike|ccm/i)
    expect(words).not.toMatch(/\.(com|net|ai)\b|\bAI\b|\d/i)
  })

  it('leaves out what some leagues do not have', () => {
    expect(words).not.toMatch(/week|matchup|head.to.head|lineup|playoff|waiver|trade/i)
  })

  it('draws its robot from a cut-out, never from the create page still or clip', () => {
    expect(page).toContain(`robot: '/art/${film}.webp'`)
    expect(page).not.toMatch(/sports\/thumbnail|sports\/videos/)
  })
})

it('writes ALLFANTASY and nothing else on the arena boards', () => {
  const drawing = readFileSync(root('scripts/media/league-intros/sports.js'), 'utf8')
  expect([...new Set([...drawing.matchAll(/\bfillText\('([^']*)'/g)].map((m) => m[1]))]).toEqual(['ALLFANTASY'])
})

describe.each(['NBA', 'NCAAB'])('the %s create page tile', (sport) => {
  // The tile lays its own title and description over its clip, so the intro's big words would sit right behind them.
  it('plays the wordless cut of the basketball film, not the league intro and not the old clip', () => {
    const { video } = SPORT_MEDIA[sport]
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'basketball-tile': { page: 'basketball', out: ['${video.slice(1)}']`)
    expect(print(video)).not.toBe(print('/media/create-league/sports/videos/Basketball.mp4'))
    expect(print(video)).not.toBe('5d269c558da8c52dbdd7f8683a34993ab1341ef9cc0a605ae5cf7d13e5f9e915')
    expect(statSync(publicFile(video)).size).toBeLessThan(6_000_000)
  })
})

it('college football plays the football film too, with the same still', () => {
  expect(resolveSportLeagueIntro({ sport: 'NCAAF', conceptKey: 'redraft' })).toEqual(resolveSportLeagueIntro({ sport: 'NFL', conceptKey: 'redraft' }))
})

describe.each([
  // The clip and the picture each tile used to show, with league, team, sponsor and kit-maker marks in them.
  ['Baseball', 'MLB', OLD_BASEBALL_CLIP, 'c450008d6b2e60f213acf37fc9dd23c9c0f98c4d49a4892adc6aeecd041faf99'],
  ['Football', 'NFL', '1750b7ca5c15a63b9b7dacee1d8b4c2d392c2dd65d3b36e6bf4f268196c03cbd', '3b5e8f93011b7f2cc98b67367087423f624d98dcc01f1c19eb950e7ca42e1c9e'],
  ['Hockey', 'NHL', '38725b4fd79acac60f500cbdb26a635208f2634dc5f5182acb877314937806f5', '86dec08b2a74148b4bc739e8b767a1c234215691628d8a27d753545120447f41'],
  ['Soccer', 'SOCCER', '1f7a1480d06371986ee8ffc57fade95baf4dad1ee1b12d749b0bd4f5ca54526e', '434b2ad2355d3e8dddafcd438db3e05999e46da9745c3ca3e429639d1cfac67e'],
] as const)('the %s create page tile', (name, sport, oldClip, oldPicture) => {
  const { video, fallback, poster } = SPORT_MEDIA[sport]

  it('plays the wordless cut at both of its addresses, not the league intro and not the old clip', () => {
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'${name.toLowerCase()}-tile': tile('${name}')`)
    expect(print(video)).toBe(print(fallback!))
    expect(print(video)).not.toBe(print(`/media/league-intros/sports/${name}.mp4`))
    expect(print(video)).not.toBe(oldClip)
    expect(statSync(publicFile(video)).size).toBeLessThan(6_000_000)
  })

  it('shows the picture without the marks, at both of its addresses', () => {
    expect(print(poster!)).toBe(print(`/${name}.png`))
    expect(print(poster!)).not.toBe(oldPicture)
  })
})

it('the basketball picture has lost its marks too, at both of its addresses', () => {
  expect(print(SPORT_MEDIA.NBA.poster!)).toBe(print('/Basketball.png'))
  expect(print('/Basketball.png')).not.toBe('236fde4961a558265f36b7973b280fd595b2d5e5deaec5285d858738df857038')
})

it.each([
  // The first clean-up of each picture missed a mark or two: a board that named a league, a team crest, the tick on a glove.
  ['/Football.png', 'ba87c51eee4bb45c4a7ab5fa2fbf722fee62a2d462a4e3e9b2acf4f2b448602b'],
  ['/Hockey.png', '41ba7c885b1a99c2ccdb71abf1632a5744c3850b6b060c0041e5709c155cef2c'],
  ['/Soccer.png', '49e905f68d95d6d153ef1356edb66341af36ff5552e12e4f59dd5c15d85aadff'],
  ['/Basketball.png', '450f8a4536e722a94ea8fd0825b5bf8670c3acabb9532b413ab85ad00dc8eb45'],
  ['/league-type-c2c.png', 'ea736ca0ee4b4d4aaf6a98a11b97bfbf41e2722c137865889bcc338bb6dac74e'],
  ['/league-type-idp.png', '50b8a70653b2b7d90cb3cc780883951bc1b519e85aa0f7c764c93424dcabdf47'],
])('%s is the picture from the second look, with the last marks gone', (picture, firstLook) => {
  expect(print(picture)).not.toBe(firstLook)
})
