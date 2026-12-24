/**
 * Mid-size league art for wide surfaces (the skinned league header): public/league-art/hero/*.webp.
 *
 * public/league-art/*.webp are 256px icons and go soft when a skin stretches them across a header; the
 * originals are 1-2 MB each. Run this after an original changes: node scripts/build-league-hero-art.cjs
 */
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')

const root = path.join(__dirname, '..', 'public')
/** Output name (same as the 256px file) -> original. */
const ART = {
  'af-robot-king': 'af-robot-king.png',
  'league-type-best-ball': 'league-type-best-ball.png',
  'league-type-big-brother': 'league-type-big-brother.png',
  'league-type-c2c': 'league-type-c2c.png',
  'league-type-devy': 'league-type-devy.png',
  'league-type-dynasty': 'league-type-dynasty.png',
  'league-type-guillotine': 'league-type-guillotine.png',
  'league-type-idp': 'league-type-idp.png',
  'league-type-keeper': 'league-type-keeper.png',
  'league-type-salary-cap': 'league-type-salary-cap.png',
  'league-type-survivor': 'league-type-survivor.png',
  'league-type-tournament': 'league-type-tournament.png',
  'league-type-zombie': 'league-type-zombie.png',
  'pirate-hero': 'images/league-types/pirate-hero.png',
}

async function main() {
  const out = path.join(root, 'league-art', 'hero')
  fs.mkdirSync(out, { recursive: true })
  for (const [name, source] of Object.entries(ART)) {
    const file = path.join(out, `${name}.webp`)
    const before = await sharp(path.join(root, source)).metadata()
    const side = Math.min(800, before.width, before.height)
    const info = await sharp(path.join(root, source))
      // A centred square, which is how the 256px icons were cut, so the skins frame the same picture.
      .resize({ width: side, height: side, fit: 'cover' })
      .webp({ quality: 74, effort: 6 })
      .toFile(file)
    console.log(`${name}: ${before.width}x${before.height} -> ${info.width}x${info.height}, ${Math.round(info.size / 1024)} KB`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
