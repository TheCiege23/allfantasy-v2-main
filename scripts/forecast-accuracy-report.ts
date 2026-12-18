/** Offline, read-only owner review. See docs/forecast-accuracy.md. */
import { readFileSync, writeFileSync } from 'node:fs'
import { prisma } from '@/lib/prisma'
import { previewForecastAccuracy, type ForecastAccuracyRecord } from '@/lib/season-forecast/forecastAccuracy'
import { accuracyReport } from '@/lib/season-forecast/accuracyReport'

function landingTheme() {
  const global = readFileSync('app/globals.css', 'utf8')
  const core = readFileSync('components/core-app/af-core.css', 'utf8')
  const fonts = (global.match(/@font-face\s*\{[^}]+\}/g) ?? []).filter(face =>
    /\/fonts\/landing\//.test(face) && /font-weight:\s*(400|500|700|800);/.test(face))
    .map(face => face.replace(/src:[^;]+;/, () => {
      const file = face.match(/\/fonts\/landing\/[\w.-]+\.woff2/)?.[0]
      if (!file) throw new Error('Missing landing font')
      return "src:url(data:font/woff2;base64," + readFileSync('public'+file).toString('base64') + ") format('woff2');"
    }))
  const shared = global.match(/^\s*--af-(?:[\w-]+-face|field-art):[^\n]+/gm)
  const tokens = (mode: number) => ['bg','surface','text','muted','line','line2','accent','good'].map(name => {
    const matches = core.match(new RegExp('^\\s*--'+name+':[^;]+;', 'gm'))
    if (!matches?.[mode]) throw new Error('Missing palette token '+name)
    return matches[mode]
  }).join('\n')
  return fonts.join('\n')+'\n:root{'+shared?.join('\n')+tokens(0)+'}html[data-mode=light]{'+tokens(1)+'}'
}

async function main() {
  const [year, output, mode] = process.argv.slice(2)
  if (!year || !/^20\d\d$/.test(year) || !output?.endsWith('.html') || (mode && !['--preview','--publication-preview'].includes(mode))) {
    throw new Error('Expected YEAR output.html [--preview | --publication-preview]')
  }
  const season = Number(year)
  const record = mode === '--preview' ? await previewForecastAccuracy(season) :
    (await prisma.sportsDataCache.findUnique({ where: { cacheKey: 'forecast_accuracy:'+year }, select: { data: true } }))?.data as unknown as ForecastAccuracyRecord
  if (!record || record.version !== 2 || record.season !== season) throw new Error('No matching graded record')
  writeFileSync(output, accuracyReport(record, landingTheme(), mode === '--publication-preview'), { flag: 'wx' })
  console.log(JSON.stringify({ season, gradedAt: record.gradedAt, cohorts: record.cohorts.length }))
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Report unavailable')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
