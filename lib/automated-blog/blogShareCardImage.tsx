import { ImageResponse } from 'next/og'
import { shareFontOptions } from '@/lib/fonts/shareFontOptions'

export const BLOG_SHARE_CARD_SIZE = { width: 1200, height: 630 } as const

/**
 * The 1200×630 share card for a blog post: the post's title on the brand background, with its
 * sport and category above it. Pure drawing, no data access, so the route stays a thin loader and
 * the card can be rendered on its own to look at.
 */
export async function renderBlogShareCard(title: string, label: string): Promise<ImageResponse> {
  // Long titles step down a size rather than spilling off the card.
  const titleSize = title.length > 60 ? 60 : 72
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: '64px 72px',
          fontFamily: 'Archivo',
          background: 'linear-gradient(135deg, #06111e 0%, #0a1d30 60%, #0c3953 100%)',
          color: '#f4f9fc',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 34, fontWeight: 800, letterSpacing: -0.5 }}>
          <span style={{ color: '#65e4fa' }}>All</span>
          <span>Fantasy</span>
          <span style={{ marginLeft: 18, fontFamily: 'Sedgwick Ave Display', fontSize: 34, fontWeight: 400, color: '#65e4fa' }}>Blog</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {label ? (
            <div
              style={{
                display: 'flex',
                fontSize: 26,
                fontWeight: 700,
                letterSpacing: 2,
                textTransform: 'uppercase',
                color: '#65e4fa',
                marginBottom: 20,
              }}
            >
              {label}
            </div>
          ) : null}
          <div style={{ display: 'flex', fontSize: titleSize, fontFamily: 'Anton', fontWeight: 400, lineHeight: 1.14 }}>
            {title}
          </div>
        </div>
        <div style={{ display: 'flex', fontSize: 26, color: '#adc2d8' }}>allfantasy.ai</div>
      </div>
    ),
    { ...BLOG_SHARE_CARD_SIZE, ...await shareFontOptions() },
  )
}
