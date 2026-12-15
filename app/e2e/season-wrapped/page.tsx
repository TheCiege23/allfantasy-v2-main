import { notFound } from 'next/navigation'
import { SeasonWrappedPreviewClient } from './SeasonWrappedPreviewClient'

/**
 * Dev-only preview of Season Wrapped (the season recap as a slide deck), from a sample season run
 * through the real recap calculation. 404s in production. `?lang=es` for Spanish, `?long=1` for very
 * long team names.
 */
export default async function SeasonWrappedPreviewPage(props: { searchParams?: Promise<{ lang?: string; long?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const sp = (await props.searchParams) ?? {}
  return <SeasonWrappedPreviewClient language={sp.lang === 'es' ? 'es' : 'en'} long={sp.long === '1'} />
}
