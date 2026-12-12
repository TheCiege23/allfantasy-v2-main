import { NextRequest } from 'next/server'
import { proxyToExisting } from '@/lib/api/proxy-adapter'

export async function GET(req: NextRequest) {
  return proxyToExisting(req, { targetPath: '/api/league/list' })
}

// No POST: creating a league is POST /api/leagues. The POST here forwarded to the deprecated
// POST /api/league/create, which was deleted 2026-12-12 after 14 days of production logs showed no
// caller (the iOS app is a web view and creates through /api/leagues).
