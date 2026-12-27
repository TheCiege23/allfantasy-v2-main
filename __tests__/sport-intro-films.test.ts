import { createHash } from 'node:crypto'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { LEAGUE_TYPE_MEDIA, SPORT_MEDIA } from '@/lib/create-league-v2/theme'
import { getLeagueTypeMedia } from '@/lib/league-media/leagueTypeMedia'
import { resolveSportLeagueIntro } from '@/lib/league-media/sportLeagueIntros'

const root = (file: string) => path.join(process.cwd(), file)
const publicFile = (url: string) => root(`public${decodeURIComponent(url)}`)
const print = (url: string) => createHash('sha256').update(readFileSync(publicFile(url))).digest('hex')

/** Every word on screen goes through headline(), line() or label(). */
function wordsOf(film: 'football' | 'hockey' | 'soccer' | 'basketball' | 'baseball'): string {
  const page = readFileSync(root(`scripts/media/league-intros/${film}.html`), 'utf8')
  return [...page.matchAll(/\b(?:headline|line|label)\('([^']+)'/g)].map((m) => m[1]).join(' | ')
}

// It opened on an MLB logo, and its robot wore Nike marks. It played at all three baseball addresses.
const OLD_BASEBALL_CLIP = 'c15dd8d40778737bf0ae615629858aa47c2cb246dcdc18289b178c5d54b767eb'

// NFL shields and Nike swooshes on the kit, and an NFL shield on the stadium sign.
const OLD_FOOTBALL_INTRO = '4510d689c62cfad60252a7a6e5fd3c7ab2056c009ca3617503053e7973be3674'

describe.each([
  // The last column is the film each address used to play: real players' names, invented stats, league and sponsor marks.
  ['football', 'NFL', '/media/league-intros/sports/Football.mp4', OLD_FOOTBALL_INTRO],
  ['football', 'NCAAF', '/media/league-intros/sports/Football.mp4', OLD_FOOTBALL_INTRO],
  ['hockey', 'NHL', '/media/league-intros/sports/Hockey.mp4', 'b7fe962ae31bf4117839a880982aaf3930e6fe8ddac0af6130357dd9fd1922b2'],
  ['soccer', 'SOCCER', '/media/league-intros/sports/Soccer.mp4', 'e16840134990b4bcbd2c9e78dd48a5775e9fac6fad9dbf32aaabad4de48cd2d3'],
  ['basketball', 'NBA', '/media/create-league/sports/videos/Basketball.mp4', '5d269c558da8c52dbdd7f8683a34993ab1341ef9cc0a605ae5cf7d13e5f9e915'],
  ['baseball', 'MLB', '/media/league-intros/sports/Baseball.mp4', OLD_BASEBALL_CLIP],
] as const)('the %s film (%s)', (film, sport, url, old) => {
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

  it('draws its robot from a cut-out, never from the create-page still or clip', () => {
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

describe.each([
  // The last column is the clip the tile used to play, with the leagues' logos, their sponsors and the kit makers in it.
  ['football', 'NFL', 'Football', '1750b7ca5c15a63b9b7dacee1d8b4c2d392c2dd65d3b36e6bf4f268196c03cbd'],
  ['football', 'NCAAF', 'Football', '1750b7ca5c15a63b9b7dacee1d8b4c2d392c2dd65d3b36e6bf4f268196c03cbd'],
  ['hockey', 'NHL', 'Hockey', '38725b4fd79acac60f500cbdb26a635208f2634dc5f5182acb877314937806f5'],
  ['soccer', 'SOCCER', 'Soccer', '1f7a1480d06371986ee8ffc57fade95baf4dad1ee1b12d749b0bd4f5ca54526e'],
  ['baseball', 'MLB', 'Baseball', OLD_BASEBALL_CLIP],
])('the %s create page tile (%s)', (film, sport, file, old) => {
  it('plays the wordless cut at both of its addresses, not the league intro and not the old clip', () => {
    const { video, fallback } = SPORT_MEDIA[sport]
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'${film}-tile': { page: '${film}', out: ['${video.slice(1)}', '${fallback!.slice(1)}']`)
    expect(print(video)).toBe(print(fallback!))
    expect(print(video)).not.toBe(print(`/media/league-intros/sports/${file}.mp4`))
    expect(print(video)).not.toBe(old)
    expect(statSync(publicFile(video)).size).toBeLessThan(6_000_000)
  })
})

describe.each([
  // The last column is the picture as it was, with the marks. The playoff push card shows these pictures too.
  ['NFL', 'Football', '3b5e8f93011b7f2cc98b67367087423f624d98dcc01f1c19eb950e7ca42e1c9e'],
  ['NCAAF', 'Football', '3b5e8f93011b7f2cc98b67367087423f624d98dcc01f1c19eb950e7ca42e1c9e'],
  ['NHL', 'Hockey', '86dec08b2a74148b4bc739e8b767a1c234215691628d8a27d753545120447f41'],
  ['SOCCER', 'Soccer', '434b2ad2355d3e8dddafcd438db3e05999e46da9745c3ca3e429639d1cfac67e'],
  ['NBA', 'Basketball', '236fde4961a558265f36b7973b280fd595b2d5e5deaec5285d858738df857038'],
  ['NCAAB', 'Basketball', '236fde4961a558265f36b7973b280fd595b2d5e5deaec5285d858738df857038'],
  ['MLB', 'Baseball', 'c450008d6b2e60f213acf37fc9dd23c9c0f98c4d49a4892adc6aeecd041faf99'],
])('the %s picture', (sport, file, old) => {
  it('is the one with the league, sponsor and kit-maker marks painted out, at both of its addresses', () => {
    const { poster } = SPORT_MEDIA[sport]
    expect(poster).toBe(`/media/create-league/sports/thumbnail/${file}.png`)
    expect(print(poster!)).toBe(print(`/${file}.png`))
    expect(print(poster!)).not.toBe(old)
  })
})

// Two league types carried real football's marks as well: the NFL shield, team logos on the stadium's boards, and kit makers' names and marks.
describe.each([
  ['idp', 'IDP', {
    picture: 'ba55c8c478d001a1b393420d1421b79888328c6ab8664f77f69fd1cf4a70ec37', clip: 'ae93bff01fcfdc50aeecb194c55b7d53fcf7df2153c3ea1bdb722c3b766f4fbd',
    icon: '82ab5d6a517fb25390c28df74006d6e954650ab4898069ba7f4aae111d4c86ab', hero: '687e4b5ef44468b175a07d1fdd453139d9b9403bb31062c1414fbcd547fe525c',
  }],
  ['c2c', 'C2C', {
    picture: 'ec4287e94fa19084aa9e538e1068a565557517e33e0ccfda8b42d06038ba3b85', clip: '42c899148b243e2bb9b33abc071e236720f8a4920585613179331eda8ba73671',
    icon: 'ffb16d28481b92100428f71c98e5bf887f5fdb5bf711f2ab5d63946fd6c913eb', hero: 'e9f3afe3eececb4401ed129b4c6a23a82647a9510402bafe4da3e6cb2e87f84e',
  }],
] as const)('the %s league type', (type, file, old) => {
  const tile = LEAGUE_TYPE_MEDIA[type], media = getLeagueTypeMedia(type)

  it('shows the cleaned picture at both of its addresses, and in the small art cut from it', () => {
    expect(print(tile.poster!)).toBe(print(media.thumbnail))
    expect(print(tile.poster!)).not.toBe(old.picture)
    expect(print(media.defaultLeagueImageUrl)).not.toBe(old.icon)
    expect(print(`/league-art/hero/league-type-${type}.webp`)).not.toBe(old.hero)
  })

  it('plays one clip at both of its addresses, drawn from that picture and not generated', () => {
    expect(readFileSync(root('scripts/media/league-intros/render.mjs'), 'utf8')).toContain(`'${type}-tile': { page: 'league-type', size: [832, 1248], out: ['${tile.video.slice(1)}', '${media.selectionVideo.slice(1)}']`)
    expect(readFileSync(root('scripts/media/league-intros/league-type.html'), 'utf8')).toContain(`still: '${file}'`)
    expect(print(tile.video)).toBe(print(media.selectionVideo))
    expect(print(tile.video)).not.toBe(old.clip)
    expect(statSync(publicFile(tile.video)).size).toBeLessThan(6_000_000)
  })
})

it('the IDP league intro is the one with the marks painted out, at the address leagues already store', () => {
  const { introVideo } = getLeagueTypeMedia('idp')
  expect(introVideo).toBe('/league-type-idp-intro.mp4')
  expect(print(introVideo)).not.toBe('7b9621c43a3c9c55d6ea9c3bd827faec68b92ad31e01aca921b81e45b1bb86da')
})
