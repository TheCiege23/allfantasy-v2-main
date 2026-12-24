import type { Metadata } from 'next'
import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import AIToolSeoLanding from '@/components/seo/AIToolSeoLanding'
import { LandingToolVisitTracker } from '@/components/landing/LandingToolVisitTracker'
import { AI_TOOL_PAGES, getAIToolPageCanonical, getAIToolPageJsonLd } from '@/lib/seo-landing/ai-tool-pages'
import { buildSeoMeta } from '@/lib/seo'
import { authOptions } from '@/lib/auth'
import { CHIMMY_CHAT_PATH } from '@/lib/chimmy-chat/AIContextRouter'

const slug = 'ai-chat'
const config = AI_TOOL_PAGES[slug]

export const metadata: Metadata = buildSeoMeta({
  title: config.title,
  description: config.description,
  canonical: getAIToolPageCanonical(slug),
})

export const dynamic = 'force-dynamic'

/**
 * The public "AI chat" page that search engines list. Signed in, it is the way in to Chimmy itself:
 * it used to hold a second, older chat of its own, with none of the drawer's Chimmy features.
 */
export default async function AIChatPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const jsonLd = getAIToolPageJsonLd(slug)

  let session: { user?: { id?: string } } | null = null
  try {
    session = (await getServerSession(authOptions))
  } catch (error) {
    console.error('[ai-chat] getServerSession failed:', error)
  }

  if (session?.user?.id) {
    const carried = new URLSearchParams()
    for (const [key, value] of Object.entries((await props.searchParams) ?? {})) {
      if (typeof value === 'string') carried.set(key, value)
    }
    const query = carried.toString()
    redirect(query ? `${CHIMMY_CHAT_PATH}?${query}` : CHIMMY_CHAT_PATH)
  }

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <LandingToolVisitTracker path="/ai-chat" toolName="Chimmy Chat" />
      <AIToolSeoLanding config={config} />
    </>
  )
}
