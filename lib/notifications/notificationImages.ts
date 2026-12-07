import { sleeperPlayerHeadshot } from '@/lib/sports-data/headshots'

/** A remote image safe to render in an email, push banner, or inbox row. */
export function notificationImageUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

export function nflNotificationImage(playerId: unknown): string | null {
  if (typeof playerId !== 'string') return null
  const id = playerId.replace(/^sleeper:/, '')
  return /^[1-9]\d*$|^[A-Z]{2,3}$/.test(id) ? sleeperPlayerHeadshot(id) : null
}

export function notificationImageFromMeta(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null
  const { imageUrl, sport, sleeperId } = meta as Record<string, unknown>
  return notificationImageUrl(imageUrl) ?? (typeof sport === 'string' && sport.toUpperCase() === 'NFL' ? nflNotificationImage(sleeperId) : null)
}
