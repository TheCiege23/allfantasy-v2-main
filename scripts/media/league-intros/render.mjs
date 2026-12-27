#!/usr/bin/env node
/**
 * Renders a league intro film from its page here, kit.js and score.py:
 *
 *   hockey, soccer, football   public/media/league-intros/sports/<Sport>.mp4
 *   hockey-tile, soccer-tile, football-tile   public/media/create-league/sports/videos/<Sport>.mp4 and public/<Sport>.mp4:
 *              the same films with no words, for the create page's tiles, which lay their own over them
 *   basketball public/media/create-league/sports/videos/Basketball.mp4
 *   basketball-tile   public/Basketball.mp4, no words again
 *   baseball   public/media/league-intros/sports/Baseball.mp4
 *   baseball-tile     public/media/create-league/sports/videos/Baseball.mp4 and public/Baseball.mp4, no words again
 *   survivor   public/survivor/Survivor League Intro.mp4 and public/league-type-survivor-intro.mp4 (one film, two addresses)
 *   dynasty    public/league-type-dynasty-intro.mp4
 *   c2c, idp   public/league-type-<c2c or idp>-intro.mp4, both from concept.html
 *   c2c-tile, idp-tile   the wordless loops behind their cards on the create page, at both of their addresses
 *   survivor-guilly   public/league-type-survivor-guilly-intro.mp4
 *   survivor-guilly-tile   the wordless loop behind its card on the create page
 *   draft-snake, draft-linear, draft-auto, draft-offline   public/media/create-league/drafts/videos/<name>.mp4
 *   bracket-basketball, bracket-hockey, bracket-soccer   the silent loops at the top of the bracket challenges,
 *              public/videos/brackets/<challenge>/, with their stills in public/images/brackets/<challenge>/
 *   bracket-cup    the clip that opens the World Cup pools, and the still a shared link to them shows
 *   bracket-path   the film with words that plays when you open a World Cup bracket, from soccer.html
 *   bracket-logo   the pools' mark, a picture and not a film
 *
 * and each one's still, which is all a viewer with reduced motion sees: public/media/league-intros/<film>-poster.jpg,
 * or for a draft the picture beside its film. Those stills are JPEGs named .png, as they always were.
 * The films keep their old addresses on purpose: a league stores its intro's address when it is created, so a new
 * name would leave every league that already exists on the old film.
 *
 * Needs Chromium through Playwright (or CHROMIUM_PATH), ffmpeg, and python with numpy (or PYTHON). From the repo root:
 *   node scripts/media/league-intros/render.mjs survivor                        the film and its still
 *   node scripts/media/league-intros/render.mjs survivor --stills <dir> 1.8 4.6   single frames, to look at
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const draft = (label, ...more) => ({
  page: 'draft', size: [832, 1248], out: [`media/create-league/drafts/videos/${label}.mp4`, ...more],
  poster: `media/create-league/drafts/thumbnails/${label}.png`, posterAt: 6.1,
})
const tile = (sport) => ({ page: sport.toLowerCase(), out: [`media/create-league/sports/videos/${sport}.mp4`, `${sport}.mp4`], poster: false })
const loop = (label) => ({
  page: 'concept', size: [640, 960], poster: false,
  out: [`media/create-league/concept/videos/${label}.mp4`, `league-type-${label.toLowerCase()}.mp4`],
})
const challenge = (where, file) => ({
  page: 'bracket', silent: true, out: [`videos/brackets/${where}/${file}.mp4`], poster: `images/brackets/${where}/${file}-poster.png`, posterAt: 4.3,
})
const FILMS = {
  // The sport films use no clip: sports.js draws them, round the robots in art/.
  hockey: { out: ['media/league-intros/sports/Hockey.mp4'], posterAt: 2.6 },
  'hockey-tile': tile('Hockey'),
  soccer: { out: ['media/league-intros/sports/Soccer.mp4'], posterAt: 2.6 },
  'soccer-tile': tile('Soccer'),
  football: { out: ['media/league-intros/sports/Football.mp4'], posterAt: 2.6 },
  'football-tile': tile('Football'),
  basketball: { out: ['media/create-league/sports/videos/Basketball.mp4'], posterAt: 2.6 },
  'basketball-tile': { page: 'basketball', out: ['Basketball.mp4'], poster: false },
  baseball: { out: ['media/league-intros/sports/Baseball.mp4'], posterAt: 2.6 },
  'baseball-tile': tile('Baseball'),
  survivor: { clip: 'Survivor.mp4', out: ['survivor/Survivor League Intro.mp4', 'league-type-survivor-intro.mp4'], posterAt: 14.4 },
  dynasty: { clip: 'Dynasty.mp4', out: ['league-type-dynasty-intro.mp4'], posterAt: 13.4 },
  c2c: { page: 'concept', out: ['league-type-c2c-intro.mp4'], posterAt: 2.6 },
  'c2c-tile': loop('C2C'),
  idp: { page: 'concept', out: ['league-type-idp-intro.mp4'], posterAt: 2.6 },
  'idp-tile': loop('IDP'),
  'survivor-guilly': { clip: 'Guillotine.mp4', out: ['league-type-survivor-guilly-intro.mp4'], posterAt: 1.95 },
  'survivor-guilly-tile': {
    page: 'survivor-guilly', clip: 'Guillotine.mp4', size: [960, 540], out: ['media/create-league/concept/videos/Survivor Guilly.mp4'],
    poster: 'media/create-league/concept/thumbnails/Survivor Guilly.jpg', posterAt: 1,
  },
  'draft-snake': draft('Snake Draft', 'media/create-league/drafts/videos/Snake Draft Intro.mp4'),
  'draft-linear': draft('Linear Draft'),
  'draft-auto': draft('Auto Draft'),
  'draft-offline': draft('Offline Draft'),
  'bracket-basketball': challenge('nba-playoffs', 'af-nba-playoffs-hero'),
  'bracket-hockey': challenge('nhl-playoffs', 'af-nhl-playoffs-hero'),
  'bracket-soccer': challenge('world-cup', 'af-world-cup-challenge-hero'),
  'bracket-cup': {
    page: 'bracket', silent: true, size: [1920, 1080], out: ['videos/brackets/world-cup/af-world-cup-hero.mp4'],
    poster: 'images/brackets/world-cup/af-world-cup-hero-poster.jpg', posterAt: 3.6,
  },
  'bracket-path': { page: 'soccer', out: ['videos/world-cup/allfantasy-world-cup-path-to-greatness.mp4'], poster: false },
  'bracket-logo': { page: 'bracket', picture: 'images/brackets/world-cup/af-world-cup-logo.png' },
}
const [name, ...rest] = process.argv.slice(2), film = FILMS[name]
if (!film) { console.error(`Which film? ${Object.keys(FILMS).join(' or ')}`); process.exit(2) }

const { chromium } = createRequire(import.meta.url)('playwright')
const HERE = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.resolve(HERE, '../../../public')
const FPS = 30
const [WIDE, TALL] = film.size ?? [1280, 720]
const WORKERS = Number(process.env.WORKERS) || 3
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' }
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' })

const work = mkdtempSync(path.join(tmpdir(), `${name}-intro-`))
let browser, server
try {
  // The robot is cut from the create page's own clip, as single frames, so any second of the film can be drawn alone.
  if (film.clip) mkdirSync(path.join(work, 'clip'))
  if (film.clip) ffmpeg('-i', path.join(PUBLIC, 'media/create-league/concept/videos', film.clip), '-map', '0:v:0', '-q:v', '2', path.join(work, 'clip/%04d.jpg'))

  server = createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = path.join(url === '/' ? HERE : /^\/(kit|sports)\.js$/.test(url) || url.startsWith('/art/') ? HERE : url.startsWith('/clip/') ? work : PUBLIC, url === '/' ? `${film.page ?? name}.html` : path.normalize(url))
    if (!existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const open = async () => {
    const page = await browser.newPage({ viewport: film.size ? { width: WIDE, height: TALL } : { width: 1920, height: 1080 } })
    page.on('pageerror', (e) => { throw e })
    await page.goto(`http://127.0.0.1:${server.address().port}/?film=${name}`)
    return { page, cuts: await page.evaluate(() => window.ready) }
  }
  const shot = async (page, file, t) => writeFileSync(file, Buffer.from(await page.evaluate((s) => window.frame(s), t), 'base64'))

  if (film.picture) {
    const { page } = await open()
    writeFileSync(path.join(PUBLIC, film.picture), Buffer.from(await page.evaluate(() => window.picture()), 'base64'))
  } else if (rest[0] === '--stills') {
    const [, dir, ...times] = rest
    mkdirSync(dir, { recursive: true })
    const { page } = await open()
    for (const t of times) await shot(page, path.join(dir, `${name}-${t}.jpg`), Number(t))
  } else {
    const pages = await Promise.all(Array.from({ length: WORKERS }, open))
    const { cuts } = pages[0]
    mkdirSync(path.join(work, 'intro'))
    await Promise.all(pages.map(async ({ page }, w) => {
      for (let i = w; i < Math.round(cuts.end * FPS); i += WORKERS) await shot(page, path.join(work, 'intro', `${String(i).padStart(4, '0')}.jpg`), i / FPS)
    }))
    if (!film.silent) execFileSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [path.join(HERE, 'score.py'), name, work, JSON.stringify(cuts)], { stdio: 'inherit' })
    const [first, ...copies] = film.out.map((file) => path.join(PUBLIC, file))
    ffmpeg('-framerate', `${FPS}`, '-i', path.join(work, 'intro/%04d.jpg'), ...(film.silent ? [] : ['-i', path.join(work, 'intro.wav')]), '-vf', `scale=${WIDE}:${TALL}:flags=lanczos:out_range=tv`,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-map_metadata', '-1', first)
    for (const copy of copies) copyFileSync(first, copy)
    if (film.poster !== false) {
      await shot(pages[0].page, path.join(work, 'poster.jpg'), film.posterAt)
      ffmpeg('-i', path.join(work, 'poster.jpg'), '-vf', `scale=${WIDE}:${TALL}`, '-q:v', '4', path.join(work, 'still.jpg'))
      copyFileSync(path.join(work, 'still.jpg'), path.join(PUBLIC, film.poster ?? `media/league-intros/${name}-poster.jpg`))
    }
  }
} finally {
  await browser?.close(); server?.close(); rmSync(work, { recursive: true, force: true })
}
