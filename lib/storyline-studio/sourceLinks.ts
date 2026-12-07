export function safePublisherUrl(value: string | null | undefined) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 400 ? url.href : undefined
  } catch {
    return undefined
  }
}

type Article = { title: string; source: string; sourceUrl: string | null; publishedAt: Date | null }

export function matchingPublisherUrl(news: { headline: string; source: string; publishedAt: Date }, articles: readonly Article[]) {
  const urls = new Set(articles.flatMap((article) => {
    if (news.headline.trim() !== article.title.trim() || news.source.trim().toLowerCase() !== article.source.trim().toLowerCase()
      || !article.publishedAt || Math.abs(article.publishedAt.getTime() - news.publishedAt.getTime()) > 120_000) return []
    const url = safePublisherUrl(article.sourceUrl)
    return url ? [url] : []
  }))
  return urls.size === 1 ? [...urls][0] : undefined
}
