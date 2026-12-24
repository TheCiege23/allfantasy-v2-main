/** Discord CDN avatar URL from user id + optional avatar hash (OAuth `@me`). */
export function discordAvatarUrl(userId: string, hash: string | null | undefined): string {
  if (hash) {
    return `https://cdn.discordapp.com/avatars/${userId}/${hash}.png?size=128`
  }
  // A Discord id is a numeric snowflake. Anything else (a malformed stored value) used to make
  // `BigInt()` throw during render, which took the whole Settings page to the root error boundary.
  const defaultIndex = /^\d+$/.test(userId) ? Number(BigInt(userId) % 5n) : 0
  return `https://cdn.discordapp.com/embed/avatars/${defaultIndex}.png`
}
