#!/usr/bin/env node
/**
 * Renders the King of the Hill league intro from scene.html and sound.py:
 *
 *   public/media/league-intros/king-of-the-hill.mp4           the intro (16:9, the shape of the intro player)
 *   public/media/league-intros/king-of-the-hill-poster.jpg    its still, all a viewer with reduced motion sees
 *   public/media/create-league/concept/videos/King of the Hill.mp4   the wordless loop behind the create tile
 *
 * Needs Chromium through Playwright (or CHROMIUM_PATH), ffmpeg, and python3 with numpy. Run from the repo root:
 *   node scripts/media/king-of-the-hill-intro/render.mjs             everything
 *   node scripts/media/king-of-the-hill-intro/render.mjs --stills <dir> 1.8 4.6   single frames, to look at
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
const WORKERS = 4
const TYPES = { '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' }

const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const file = name === '/' ? path.join(HERE, 'scene.html') : path.join(PUBLIC, path.normalize(name))
  if (!existsSync(file)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
})
await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const open = async () => {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  page.on('pageerror', (e) => { throw e })
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  return { page, cuts: await page.evaluate(() => window.ready) }
}
const shot = async (page, file, t, mode) => writeFileSync(file, Buffer.from(await page.evaluate(([a, b]) => window.frame(a, b), [t, mode]), 'base64'))
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' })

const work = mkdtempSync(path.join(tmpdir(), 'koth-intro-'))
try {
  const stills = process.argv.indexOf('--stills')
  if (stills > 0) {
    const [dir, ...times] = process.argv.slice(stills + 1)
    mkdirSync(dir, { recursive: true })
    const { page } = await open()
    for (const t of times) await shot(page, path.join(dir, `${t}.jpg`), Number(t.replace('loop', '')), t.startsWith('loop') ? 'loop' : 'intro')
  } else {
    const pages = await Promise.all(Array.from({ length: WORKERS }, open))
    const { cuts } = pages[0]
    const render = (mode, length) => {
      const dir = path.join(work, mode); mkdirSync(dir)
      return Promise.all(pages.map(async ({ page }, w) => {
        for (let i = w; i < Math.round(length * FPS); i += WORKERS) await shot(page, path.join(dir, `${String(i).padStart(4, '0')}.jpg`), i / FPS, mode)
      }))
    }
    await render('intro', cuts.end)
    await render('loop', cuts.loop)
    execFileSync('python3', [path.join(HERE, 'sound.py'), work, JSON.stringify(cuts)], { stdio: 'inherit' })

    const intros = path.join(PUBLIC, 'media/league-intros')
    const h264 = ['-c:v', 'libx264', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart', '-c:a', 'aac', '-b:a', '160k', '-shortest', '-map_metadata', '-1']
    ffmpeg('-framerate', `${FPS}`, '-i', path.join(work, 'intro/%04d.jpg'), '-i', path.join(work, 'intro.wav'), '-vf', 'scale=1280:720:flags=lanczos:out_range=tv', '-crf', '21', ...h264, path.join(intros, 'king-of-the-hill.mp4'))
    ffmpeg('-framerate', `${FPS}`, '-i', path.join(work, 'loop/%04d.jpg'), '-i', path.join(work, 'loop.wav'), '-vf', 'scale=960:540:flags=lanczos:out_range=tv', '-crf', '26', ...h264, path.join(PUBLIC, 'media/create-league/concept/videos/King of the Hill.mp4'))
    await shot(pages[0].page, path.join(work, 'poster.jpg'), 2.3, 'intro')
    ffmpeg('-i', path.join(work, 'poster.jpg'), '-vf', 'scale=1280:720', '-q:v', '4', path.join(intros, 'king-of-the-hill-poster.jpg'))
  }
} finally {
  await browser.close(); server.close(); rmSync(work, { recursive: true, force: true })
}
