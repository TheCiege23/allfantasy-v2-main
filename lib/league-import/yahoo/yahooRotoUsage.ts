type Usage = { played: number; max: number }
const hosts: Record<string, { host: string; game: string }> = {
  MLB: { host: 'baseball.fantasysports.yahoo.com', game: 'b1' },
  NBA: { host: 'basketball.fantasysports.yahoo.com', game: 'nba' },
  NHL: { host: 'hockey.fantasysports.yahoo.com', game: 'hockey' },
}

function value(text: string, innings: boolean) {
  const match = (innings ? /^([\d,]+)(?:\.([012]))?$/ : /^([\d,]+)$/).exec(text)
  if (!match) return null
  const units = Number(match[1]!.replace(/,/g, ''))
  const total = innings ? units * 3 + Number(match[2] ?? 0) : units
  return Number.isSafeInteger(total) && total >= 0 && total <= 50000 ? total : null
}

export function parseYahooRotoUsage(html: string): Record<string, Usage> | null {
  const table = /<section\b[^>]*\bid=['"]position-caps-roto['"][^>]*>[\s\S]*?<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1]
  if (!table || !/<th>\s*Played\s*<\/th>/i.test(table) || !/<th>\s*Max\s*<\/th>/i.test(table)) return null
  const pairs: Array<[string, Usage]> = []
  for (const [, content] of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...content!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(([, cell]) => cell!.replace(/<[^>]*>/g, '').trim())
    if (!cells.length) continue
    const [label, used, , , limit] = cells
    const pitching = /^pitchers$/i.test(label ?? '')
    const slot = pitching ? 'pitchingOuts' : label?.toUpperCase().replace(/^UTIL(?:ITY)?$/, 'UTIL')
    if (cells.length !== 5 || !slot || !/^(pitchingOuts|[A-Z0-9+/]{1,8})$/.test(slot)) return null
    const played = value(used!, pitching)
    const max = value(limit!, pitching)
    if (played == null || max == null || max < 1 || pairs.some(([previous]) => previous === slot)) return null
    pairs.push([slot, { played, max }])
  }
  return pairs.length ? Object.fromEntries(pairs) : null
}

export async function fetchPublicYahooRotoUsage(input: { sport: string; leagueId: string; leagueUrl: string | null | undefined; teamId: string; season: number }) {
  const sport = hosts[input.sport]
  if (!sport || !input.leagueUrl || !/^\d+$/.test(input.leagueId) || !/^\d+$/.test(input.teamId)) return null
  try {
    const url = new URL(input.leagueUrl)
    const path = new RegExp('^/(?:(\\d{4})/)?' + sport.game + '/' + input.leagueId + '/?$').exec(url.pathname)
    if (url.hostname !== sport.host || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password ||
      url.port || !path || (path[1] && Number(path[1]) !== input.season)) return null
    const teamUrl = new URL(url.pathname.replace(/\/$/, '') + '/' + input.teamId, 'https://' + sport.host)
    const response = await fetch(teamUrl, { redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return null
    const html = await response.text()
    return html.length <= 3_000_000 ? parseYahooRotoUsage(html) : null
  } catch {
    return null
  }
}
