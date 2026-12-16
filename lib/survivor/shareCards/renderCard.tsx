import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ImageResponse } from 'next/og'
import { shareFontOptions } from '@/lib/fonts/shareFontOptions'
import { buildShareCardContent, headlineFontSize, statsForFormat, type ShareCardContent } from './cardContent'
import { FALLBACK_FONT_CACHE_CONTROL } from './momentAccess'
import { SHARE_CARD_SIZES, type ShareCardFormat, type ShareMomentRecord } from './types'

/**
 * Server render of a Survivor share card with `next/og`, ported from the handoff's `card.html` +
 * `share.css` with landing page fonts and team-specific artwork.
 *
 * The shared local faces also work offline. Keep degraded images short-lived.
 *
 * ART. SVGs are read from `public/` and inlined as data URIs rather than passed as absolute URLs:
 * the server never fetches itself (Railway's bind address is not reachable from inside), and only
 * whitelisted `/survivor/...svg` paths can be read.
 */

const SAFE_SVG = /^\/survivor\/[a-z0-9-]+(?:\/[a-z0-9-]+)*\.svg$/
const svgCache = new Map<string, { uri: string; aspect: number } | null>()

/** Read a whitelisted public SVG as a data URI with its viewBox aspect ratio (width / height). */
export async function loadPublicSvg(publicPath: string | null): Promise<{ uri: string; aspect: number } | null> {
  if (!publicPath || !SAFE_SVG.test(publicPath)) return null
  if (svgCache.has(publicPath)) return svgCache.get(publicPath) ?? null
  try {
    const text = await readFile(path.join(process.cwd(), 'public', ...publicPath.split('/').filter(Boolean)), 'utf8')
    const box = /viewBox="\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*"/.exec(text)
    const aspect = box ? Number(box[1]) / Number(box[2]) : 1
    const value = { uri: `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`, aspect: Number.isFinite(aspect) && aspect > 0 ? aspect : 1 }
    svgCache.set(publicPath, value)
    return value
  } catch {
    svgCache.set(publicPath, null)
    return null
  }
}

const FALLBACK_CREST = '/survivor/weekly/torch-lit-icon.svg'
const DEFAULT_HERO = '/survivor/idols/immunity.svg'

type Art = { uri: string; aspect: number } | null

/** satori drops the space after an en-dash run ("3–1–1 after" → "3–1–1after"); pin it. */
function keepDashRunTogether(text: string): string {
  return text.replace(/(\d–\d+) /g, '$1\u00a0')
}

const ARCHIVO = 'Archivo'
const DISPLAY = 'Anton'
const MONO = 'JetBrains Mono'

function Card({ content, format, background, hero, crest }: { content: ShareCardContent; format: ShareCardFormat; background: Art; hero: Art; crest: Art }) {
  const size = SHARE_CARD_SIZES[format]
  const isLink = format === 'link'
  const isStory = format === 'story'
  const padding = isLink ? { t: 48, r: 56, b: 48, l: 56 } : isStory ? { t: 120, r: 80, b: 110, l: 80 } : { t: 72, r: 72, b: 64, l: 72 }
  const heroHeight = isLink ? 440 : isStory ? 780 : 560
  const midWidth = isLink ? 420 : size.width - padding.l - padding.r
  const glow = Math.round(midWidth * 0.7)
  const stats = statsForFormat(content, format)
  const headSize = headlineFontSize(format, content.headline)

  const topBar = (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontFamily: ARCHIVO, fontWeight: 800, fontSize: 34, letterSpacing: -0.68, color: '#fff' }}>
        <div style={{ width: 46, height: 46, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: ARCHIVO, fontWeight: 800, fontSize: 22, color: '#1a1204', backgroundImage: 'linear-gradient(135deg, #f1d58a, #d9b45a 55%, #a77c26)' }}>AF</div>
        <span>AllFantasy</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 18px 10px 10px', borderRadius: 999, background: 'rgba(6,17,30,.6)', border: '1px solid rgba(255,255,255,.14)', fontFamily: ARCHIVO, fontWeight: 600, fontSize: 24, color: '#e8eaf2', maxWidth: isLink ? 300 : 520 }}>
        {crest ? <img src={crest.uri} width={44} height={44} alt="" style={{ width: 44, height: 44 }} /> : null}
        <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{content.leagueName}</span>
      </div>
    </div>
  )

  const mid = (
    <div style={{ display: 'flex', position: 'relative', alignItems: 'center', justifyContent: 'center', ...(isLink ? { width: 420, height: '100%', flexShrink: 0 } : { flexGrow: 1, width: '100%' }) }}>
      <div style={{ position: 'absolute', width: glow, height: glow, borderRadius: glow, backgroundImage: `radial-gradient(circle, ${content.theme.glow} 0%, rgba(6,17,30,0) 65%)` }} />
      {hero ? <img src={hero.uri} alt="" width={Math.round(heroHeight * hero.aspect)} height={heroHeight} style={{ position: 'relative', height: heroHeight, width: Math.round(heroHeight * hero.aspect), maxWidth: midWidth, objectFit: 'contain' }} /> : null}
    </div>
  )

  const text = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: isLink ? 14 : 18, width: '100%' }}>
      <div style={{ display: 'flex' }}>
        <span style={{ display: 'flex', padding: '8px 16px', borderRadius: 6, fontFamily: ARCHIVO, fontWeight: 700, fontSize: isLink ? 20 : 22, letterSpacing: 3, textTransform: 'uppercase', color: content.theme.accent, background: 'rgba(6,17,30,.55)', border: `1.5px solid ${content.theme.accent}` }}>{content.kicker}</span>
      </div>
      <div style={{ display: 'block', fontFamily: DISPLAY, fontWeight: 400, fontSize: headSize, lineHeight: 1.04, letterSpacing: headSize * 0.01, color: content.theme.head, textShadow: '0 4px 24px rgba(0,0,0,.6)', lineClamp: isStory ? 3 : 2 }}>{content.headline}</div>
      <div style={{ display: 'flex', fontFamily: ARCHIVO, fontWeight: 500, fontSize: isLink ? 24 : 32, lineHeight: 1.35, color: '#d6d9e6' }}>{keepDashRunTogether(content.sub)}</div>
      {stats.length > 0 ? (
        <div style={{ display: 'flex', gap: 14, marginTop: 6 }}>
          {stats.map(stat => (
            <div key={stat.label} style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: isLink ? '10px 14px' : '14px 20px', borderRadius: 12, background: 'rgba(16,19,28,.78)', border: '1px solid rgba(255,255,255,.1)', minWidth: isLink ? 120 : 170 }}>
              <span style={{ fontFamily: MONO, fontWeight: 700, fontSize: isLink ? 28 : 40, color: '#fff' }}>{stat.value}</span>
              <span style={{ fontFamily: ARCHIVO, fontWeight: 600, fontSize: isLink ? 13 : 18, letterSpacing: isLink ? 1.3 : 1.8, textTransform: 'uppercase', color: '#8d93ad' }}>{stat.label}</span>
            </div>
          ))}
        </div>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: isLink ? 14 : 34, paddingTop: isLink ? 14 : 26, borderTop: '1px solid rgba(255,255,255,.12)', fontFamily: ARCHIVO, fontWeight: 600, fontSize: isLink ? 17 : 24, color: '#a3a9c2' }}>
        <span>allfantasy.ai</span>
        <span style={{ display: 'flex' }}>
          <span style={{ color: '#65e4fa', fontFamily: 'Sedgwick Ave Display', fontWeight: 400 }}>Survivor</span>
          <span>{`\u00a0· ${content.footerSport}`}</span>
        </span>
      </div>
    </div>
  )

  const veil = isLink
    ? 'linear-gradient(90deg, rgba(6,17,30,.25) 0%, rgba(6,17,30,.55) 40%, rgba(6,17,30,.94) 62%, #06111e 100%)'
    : 'linear-gradient(180deg, rgba(6,17,30,.55) 0%, rgba(6,17,30,.15) 30%, rgba(6,17,30,.35) 55%, rgba(6,17,30,.92) 82%, #06111e 100%)'

  return (
    <div style={{ display: 'flex', position: 'relative', overflow: 'hidden', width: size.width, height: size.height, background: '#06111e', color: '#f4f9fc', fontFamily: ARCHIVO, flexDirection: isLink ? 'row' : 'column', alignItems: isLink ? 'center' : 'stretch', gap: isLink ? 40 : 0, padding: `${padding.t}px ${padding.r}px ${padding.b}px ${padding.l}px` }}>
      {background ? <img src={background.uri} alt="" width={size.width} height={size.height} style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: size.height, objectFit: 'cover' }} /> : null}
      <div style={{ position: 'absolute', top: 0, left: 0, width: size.width, height: size.height, backgroundImage: veil }} />
      {/* No fragments here: satori renders a fragment as its own flex-row box. */}
      {isLink ? mid : topBar}
      {isLink ? (
        <div style={{ display: 'flex', flexDirection: 'column', width: size.width - padding.l - padding.r - 420 - 40, gap: 18, position: 'relative' }}>
          {topBar}
          {text}
        </div>
      ) : mid}
      {isLink ? null : text}
    </div>
  )
}

export async function renderShareCard(moment: ShareMomentRecord, format: ShareCardFormat, cacheControl: string): Promise<ImageResponse> {
  const content = buildShareCardContent(moment.type, moment.week, moment.payload)
  const [fonts, background, heroArt, crestArt] = await Promise.all([
    shareFontOptions().then(options => options.fonts),
    loadPublicSvg(content.backgroundPath),
    loadPublicSvg(content.heroPath),
    loadPublicSvg(content.crestPath ?? FALLBACK_CREST),
  ])
  const hero = heroArt ?? (await loadPublicSvg(DEFAULT_HERO))
  const crest = crestArt ?? (await loadPublicSvg(FALLBACK_CREST))
  const size = SHARE_CARD_SIZES[format]
  return new ImageResponse(<Card content={content} format={format} background={background} hero={hero} crest={crest} />, {
    width: size.width,
    height: size.height,
    ...(fonts ? { fonts } : {}),
    headers: {
      'Cache-Control': fonts ? cacheControl : cacheControl.startsWith('private') ? cacheControl : FALLBACK_FONT_CACHE_CONTROL,
      'Content-Disposition': `inline; filename="allfantasy-survivor-${moment.type}-week-${moment.week}-${format}.png"`,
    },
  })
}
