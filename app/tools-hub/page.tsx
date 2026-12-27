import type { Metadata } from 'next'
import { getPublicSiteOrigin } from '@/lib/site-public-origin'
import { cookies } from 'next/headers'
import { getAllSports, getAllTools } from '@/lib/tool-hub'
import { toolsHubMessages } from '@/lib/tool-hub/toolsHubMessages'
import { LANG_COOKIE_KEY } from '@/lib/i18n/constants'
import { messagesFor } from '@/lib/i18n/messages'
import ToolsHubClient from './ToolsHubClient'
import { buildMetadata } from '@/lib/seo'

/** In the reader's language. A crawler sends no language cookie, so search results keep the English title. */
export async function generateMetadata(): Promise<Metadata> {
  const m = messagesFor(toolsHubMessages, (await cookies()).get(LANG_COOKIE_KEY)?.value ?? 'en')
  return buildMetadata({
    title: m.title,
    description: m.description,
    canonical: `${getPublicSiteOrigin()}/tools-hub`,
  })
}

export default function ToolsHubPage() {
  const sports = getAllSports().map((sport) => ({ slug: sport.slug, headline: sport.headline }))
  const tools = getAllTools().map((tool) => ({
    slug: tool.slug,
    headline: tool.headline,
    openToolHref: tool.openToolHref,
  }))
  return <ToolsHubClient sports={sports} tools={tools} />
}
