#!/usr/bin/env node
/**
 * Renders the Zombie League intro from scene.html and sound.py:
 *
 *   public/league-type-zombie-intro.mp4               the intro (16:9, the shape of both intro players)
 *   public/media/league-intros/zombie-poster.jpg      its still, all a viewer with reduced motion sees
 *
 * The file keeps its old name on purpose: a league stores its intro's address when it is created, so a new
 * name would leave every league that already exists on the old film.
 *
 * Needs Chromium through Playwright (or CHROMIUM_PATH), ffmpeg, and python with numpy (or PYTHON). From the repo root:
 *   node scripts/media/zombie-intro/render.mjs                        everything
 *   node scripts/media/zombie-intro/render.mjs --stills <dir> 1.8 4.6   single frames, to look at
 */
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const HERE = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC = path.resolve(HERE, '../../../public')
const FPS = 30
const WORKERS = Number(process.env.WORKERS) || 3
const POSTER_AT = 15
const TYPES = { '.html': 'text/html', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' }
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' })

const work = mkdtempSync(path.join(tmpdir(), 'zombie-intro-'))
let browser, server
try {
  // The film is cut from the app's own zombie art. The clips become single frames, so any second can be drawn alone.
  const clips = path.join(PUBLIC, 'zombie/videos')
  for (const [name, file] of [['infect', 'whisperer/Whisperer.mp4'], ['cure', 'zombie-to-human/infection-win.mp4']]) {
    mkdirSync(path.join(work, 'clip', name), { recursive: true })
    ffmpeg('-i', path.join(clips, file), '-q:v', '2', path.join(work, 'clip', name, '%04d.jpg'))
  }
  ffmpeg('-ss', '0.15', '-i', path.join(clips, 'ambush/ambush.mp4'), '-frames:v', '1', '-q:v', '2', path.join(work, 'clip/whisperer.jpg'))

  server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = name === '/' ? path.join(HERE, 'scene.html') : path.join(name.startsWith('/clip/') ? work : PUBLIC, path.normalize(name))
    if (!existsSync(file)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(res)
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  const open = async () => {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
    page.on('pageerror', (e) => { throw e })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    return { page, cuts: await page.evaluate(() => window.ready) }
  }
  const shot = async (page, file, t) => writeFileSync(file, Buffer.from(await page.evaluate((s) => window.frame(s), t), 'base64'))

  const stills = process.argv.indexOf('--stills')
  if (stills > 0) {
    const [dir, ...times] = process.argv.slice(stills + 1)
    mkdirSync(dir, { recursive: true })
    const { page } = await open()
    for (const t of times) await shot(page, path.join(dir, `${t}.jpg`), Number(t))
  } else {
    const pages = await Promise.all(Array.from({ length: WORKERS }, open))
    const { cuts } = pages[0]
    mkdirSync(path.join(work, 'intro'))
    await Promise.all(pages.map(async ({ page }, w) => {
      for (let i = w; i < Math.round(cuts.end * FPS); i += WORKERS) await shot(page, path.join(work, 'intro', `${String(i).padStart(4, '0')}.jpg`), i / FPS)
    }))
    execFileSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [path.join(HERE, 'sound.py'), work, JSON.stringify(cuts)], { stdio: 'inherit' })
    ffmpeg('-framerate', `${FPS}`, '-i', path.join(work, 'intro/%04d.jpg'), '-i', path.join(work, 'intro.wav'), '-vf', 'scale=1280:720:flags=lanczos:out_range=tv',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '22', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-map_metadata', '-1',
      path.join(PUBLIC, 'league-type-zombie-intro.mp4'))
    await shot(pages[0].page, path.join(work, 'poster.jpg'), POSTER_AT)
    ffmpeg('-i', path.join(work, 'poster.jpg'), '-vf', 'scale=1280:720', '-q:v', '4', path.join(PUBLIC, 'media/league-intros/zombie-poster.jpg'))
  }
} finally {
  await browser?.close(); server?.close(); rmSync(work, { recursive: true, force: true })
}
