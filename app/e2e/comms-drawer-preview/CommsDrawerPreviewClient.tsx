'use client'

import { useEffect, useState } from 'react'
import { SessionProvider } from 'next-auth/react'
import { AppMusicDock } from '@/components/app-music/AppMusicDock'
import { CommsDrawer, type CommsTab } from '@/components/core-app/comms/CommsDrawer'
import type { UnreadPlace } from '@/lib/chat-core/unreadPlace'
import '@/components/core-app/af-core.css'

/* SAMPLE DATA — invented leagues, teams and messages for screenshots only. */
const ME = 'u-me'
const minsAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

const LEAGUES = [
  { id: 'L1', name: "Dynasty Bros '26", platform: 'sleeper', platformLeagueId: null, isCommissioner: true, teamCount: 12 },
  { id: 'L2', name: 'Work League Redraft', platform: 'espn', platformLeagueId: null, teamCount: 10 },
  { id: 'L3', name: 'C2C Devy', platform: 'sleeper', platformLeagueId: null, teamCount: 14 },
]

const RECAPS: UnreadPlace[] = [
  { kind: 'league', id: 'L2', name: 'Work League Redraft', count: 1, mentions: 0, preview: 'Week 15 recap', at: minsAgo(60 * 40) },
  { kind: 'league', id: 'L9', name: 'Hoops Dynasty', count: 1, mentions: 0, preview: 'Week 10 recap', at: minsAgo(60 * 41) },
]
const UNREAD: Record<string, UnreadPlace[]> = {
  recaps: RECAPS,
  many: [
    { kind: 'group', id: 't4', name: 'Week 9 · vs Gridiron Gang', count: 3, mentions: 1, preview: 'Gridiron Gang: you sure about benching Kincaid?', at: minsAgo(3) },
    { kind: 'dm', id: 't1', name: 'Gridiron Gang', count: 2, mentions: 0, preview: 'Would you move Pickens for a 2026 1st?', at: minsAgo(2) },
    { kind: 'chimmy', id: 'n1', name: 'Chimmy', count: 1, mentions: 0, preview: 'Your lineup has 2 empty spots', at: minsAgo(90), href: '/core' },
    ...RECAPS,
  ],
}
/** `?list=fail`: set on mount, read by the stand-in fetch below. */
let listFails = false

type SamplePoll = {
  question: string
  options: Array<{ id: string; text: string; votes: string[] }>
  allowMultiple?: boolean
  closed?: boolean
}
type SampleMessage = {
  id: string
  senderUserId: string | null
  senderName: string
  body: string
  createdAt: string
  messageType?: string
  metadata?: Record<string, unknown> | null
  parentMessageId?: string | null
}

/** GIF addresses on a host the renderer allows; a screenshot run serves the pictures itself. */
const gif = (id: string, title: string) => ({
  id,
  giphyId: id,
  title,
  url: `https://media.giphy.com/media/${id}/giphy.gif`,
  previewUrl: `https://media.giphy.com/media/${id}/200w.gif`,
  width: 200,
  height: 150,
})
const SAMPLE_GIFS = [
  gif('touchdown', 'Touchdown dance'),
  gif('lets-go', "Let's go"),
  gif('facepalm', 'Facepalm'),
  gif('mic-drop', 'Mic drop'),
  gif('popcorn', 'Popcorn'),
  gif('trophy', 'Trophy lift'),
  gif('fumble', 'Fumble'),
  gif('handshake', 'Handshake deal'),
  gif('crying', 'Crying'),
]

/** Emptied by the Unblock button, so a screenshot run can press it. */
let blockedPeople = [{ userId: 'u8', username: 'loudmouth_larry', displayName: 'Loudmouth Larry' }]

/** Chimmy's draft updates: one draft running (`t7`), one over (`t8`). */
const DRAFT_UPDATES: Record<string, string[]> = {
  t7: ['On deck in 5. I have two receivers and a tight end queued for you.', 'You are up in 3 picks. Top of your queue: Drake London, Trey McBride, Jayden Higgins.'],
  t8: ['That is a wrap. 15 picks in, and your receivers are the best room in the league.'],
}

const THREADS = new Map<string, SampleMessage[]>()
function threadStore(threadId: string): SampleMessage[] {
  const existing = THREADS.get(threadId)
  if (existing) return existing
  if (DRAFT_UPDATES[threadId]) {
    const updates = DRAFT_UPDATES[threadId].map((body, i, all) => ({
      id: `${threadId}-${i}`, senderUserId: null, senderName: 'Chimmy', body, messageType: 'draft_intel_queue', createdAt: minsAgo((all.length - i) * 4),
    }))
    THREADS.set(threadId, updates)
    return updates
  }
  const them = { senderUserId: 'u5', senderName: 'Gridiron Gang' }
  const me = { senderUserId: ME, senderName: 'You' }
  const seeded: SampleMessage[] = [
    { id: 'd1', ...them, body: 'You still shopping Pickens?', createdAt: minsAgo(60 * 26) },
    { id: 'd2', ...me, body: 'Depends what you have in mind 👀', createdAt: minsAgo(60 * 26 - 3) },
    { id: 'd3', ...them, body: 'I can do my 2026 1st. Probably a late one but still', createdAt: minsAgo(9) },
    {
      id: 'd3g', ...them, body: '🎬 GIF', createdAt: minsAgo(8),
      metadata: { gif: { url: SAMPLE_GIFS[0].url, previewUrl: SAMPLE_GIFS[0].previewUrl, title: SAMPLE_GIFS[0].title } },
    },
    {
      id: 'd3p', ...them, body: '📊 Who wins this trade?', messageType: 'poll', createdAt: minsAgo(6),
      metadata: {
        poll: {
          question: 'Who wins this trade?',
          options: [
            { id: 'o1', text: 'Pickens side', votes: ['u5'] },
            { id: 'o2', text: 'The 2026 1st', votes: [] },
            { id: 'o3', text: 'Dead even', votes: [] },
          ],
          allowMultiple: false,
        },
      },
    },
    { id: 'd4', ...them, body: 'Would you move Pickens for a 2026 1st?', createdAt: minsAgo(2) },
    { id: 'd5', ...me, body: 'Add a 2nd and we can talk', createdAt: minsAgo(1) },
  ]
  THREADS.set(threadId, seeded)
  return seeded
}

function respond(url: string, method: string, body: unknown): unknown {
  if (url.includes('/api/music/youtube-search')) {
    const titles = ['Lofi beats to set your lineup to', 'Sunday pregame mix: three hours of instrumental hip hop', 'Rainy day study beats', 'Late night waiver wire']
    return { status: 'ok', results: titles.map((title, n) => ({ videoId: `aaaaaaaaaa${n}`, title, channel: `Sample channel ${n + 1}`, thumb: null })) }
  }
  // next-auth re-reads the session on mount; an empty body signs the viewer out and every "You" message drew on the left.
  if (url.includes('/api/auth/session')) {
    return { user: { id: ME, name: 'You' }, expires: new Date(Date.now() + 864e5).toISOString() }
  }
  if (url.includes('/chat/moves')) {
    return {
      moves: [
        {
          id: 'mv1', kind: 'waiver', occurredAt: minsAgo(70), teamName: 'Gridiron Gang', bid: 1,
          adds: [{ id: 'p1', name: 'Samaje Perine', position: 'RB', team: 'CIN' }], drops: [],
        },
      ],
    }
  }
  if (/\/api\/app\/leagues\/[^/]+\/chat/.test(url)) {
    return {
      viewerUserId: ME,
      presence: [
        { userId: 'u2', name: 'Bolt Up', status: 'online', lastSeenAt: minsAgo(1) },
        { userId: 'u3', name: 'Hail Mary U', status: 'online', lastSeenAt: minsAgo(2) },
      ],
      messages: [
        { id: 'm1', authorId: 'u3', authorName: 'Hail Mary U', text: "At least y'all aren't Cowboys fans… we think every year is ours", createdAt: minsAgo(80) },
        { id: 'm2', authorId: 'u2', authorName: 'Bolt Up', text: '@Gridiron Gang can you switch me and @Bengal Brigade? He wants his team back', createdAt: minsAgo(78) },
        { id: 'm3', authorId: ME, authorName: 'You', text: 'commish approves 👍', createdAt: minsAgo(60) },
        { id: 'm4', authorId: 'u4', authorName: 'Texan Two-Step', text: 'Best thing that ever happened to us was Cleveland taking Watson off our hands', createdAt: minsAgo(20) },
        { id: 'm5', authorId: 'u4', authorName: 'Texan Two-Step', text: 'no notes', createdAt: minsAgo(19) },
      ],
    }
  }
  if (url.includes('/api/shared/activity')) {
    return {
      items: [
        { id: 'a1', type: 'injury', userName: 'Jake Ferguson', description: 'Jake Ferguson (TE) → Questionable — on 4 of your rosters', timestamp: minsAgo(31), leagueId: null, leagueName: null, href: '/my-players' },
        { id: 'a2', type: 'trade', userName: 'Bolt Up', description: 'Bolt Up gets George Pickens · Hail Mary U gets a draft pick', timestamp: minsAgo(95), leagueId: 'L1', leagueName: "Dynasty Bros '26" },
        { id: 'a3', type: 'waiver', userName: 'Gridiron Gang', description: 'Gridiron Gang claimed Samaje Perine, dropped Tony Pollard', timestamp: minsAgo(180), leagueId: 'L1', leagueName: "Dynasty Bros '26" },
        { id: 'a4', type: 'injury', userName: 'Kendrick Bourne', description: 'Kendrick Bourne (WR) → Questionable — on 2 of your rosters', timestamp: minsAgo(200), leagueId: null, leagueName: null, href: '/my-players' },
      ],
    }
  }
  /*
   * Conversations are STATEFUL here (2026-12-23): a send, a vote and a poll close change what the
   * next read returns, so a screenshot run can exercise the whole loop (send a GIF, cast a vote)
   * and not only a frozen transcript. In-memory, per page load.
   */
  const voteMatch = url.match(/\/api\/shared\/chat\/threads\/([^/]+)\/messages\/([^/]+)\/(vote|close-poll)/)
  if (voteMatch) {
    const [, threadId, messageId, action] = voteMatch
    const msg = threadStore(threadId).find((m) => m.id === messageId)
    const poll = (msg?.metadata as { poll?: SamplePoll } | undefined)?.poll
    if (!poll) return { error: 'Not a poll' }
    if (action === 'close-poll') poll.closed = true
    else {
      const optionId = String((body as { optionId?: unknown } | null)?.optionId ?? '')
      for (const o of poll.options) {
        const mine = o.votes.includes(ME)
        if (o.id === optionId) o.votes = mine ? o.votes.filter((v) => v !== ME) : [...o.votes, ME]
        else if (!poll.allowMultiple) o.votes = o.votes.filter((v) => v !== ME)
      }
    }
    return { status: 'ok' }
  }
  if (url.endsWith('/api/shared/chat/blocked')) return { status: 'ok', blockedUsers: blockedPeople }
  if (url.endsWith('/api/shared/chat/unblock')) {
    const id = (body as { blockedUserId?: unknown } | null)?.blockedUserId
    blockedPeople = blockedPeople.filter((b) => b.userId !== id)
    return { status: 'ok' }
  }
  const messagesMatch = url.match(/\/api\/shared\/chat\/threads\/([^/]+)\/messages/)
  if (messagesMatch) {
    const store = threadStore(messagesMatch[1])
    if (method === 'POST') {
      const sent = (body ?? {}) as { body?: string; messageType?: string; metadata?: Record<string, unknown>; parentMessageId?: string }
      const message = {
        id: `sent-${store.length + 1}`,
        senderUserId: ME,
        senderName: 'You',
        body: sent.body ?? '',
        messageType: sent.messageType ?? 'text',
        metadata: sent.metadata ?? null,
        parentMessageId: sent.parentMessageId ?? null,
        createdAt: new Date().toISOString(),
      }
      store.push(message)
      return { status: 'ok', message }
    }
    return { status: 'ok', messages: store }
  }
  if (url.includes('/api/chat/gifs')) {
    const q = new URL(url, 'http://x').searchParams.get('q') ?? ''
    const gifs = SAMPLE_GIFS.filter((g) => !q || g.title.toLowerCase().includes(q.toLowerCase()))
    return { gifs, total: gifs.length, provider: 'giphy', searchProvider: 'giphy' }
  }
  if (url.endsWith('/api/shared/chat/threads') || url.includes('/api/shared/chat/threads?')) {
    const person = (id: string, name: string) => ({ id, name, avatarUrl: null })
    return {
      threads: [
        { id: 't1', threadType: 'dm', title: 'Gridiron Gang', lastMessageAt: minsAgo(2), unreadCount: 2, memberCount: 2, context: { lastMessagePreview: 'Would you move Pickens for a 2026 1st?', lastMessageCreatedAt: minsAgo(2), members: [person('u5', 'Gridiron Gang')], otherLastActiveAt: minsAgo(1) } },
        { id: 't2', threadType: 'dm', title: 'Bolt Up', lastMessageAt: minsAgo(18), unreadCount: 0, memberCount: 2, context: { lastMessagePreview: 'lol that waiver bid', lastMessageMine: true, lastMessageSeen: true, lastMessageCreatedAt: minsAgo(18), members: [person('u2', 'Bolt Up')] } },
        { id: 't3', threadType: 'dm', title: 'Hail Mary U', lastMessageAt: minsAgo(60 * 30), unreadCount: 0, memberCount: 2, context: { lastMessagePreview: 'Sup!', lastMessageMine: true, lastMessageCreatedAt: minsAgo(60 * 30), members: [person('u3', 'Hail Mary U')] } },
        { id: 't7', threadType: 'ai', title: "Chimmy Draft Intel - Dynasty Bros '26", lastMessageAt: minsAgo(9), unreadCount: 0, memberCount: 1, context: { showInDmList: true, archived: false, lastMessagePreview: 'You are up in 3 picks.', lastMessageCreatedAt: minsAgo(9) } },
        { id: 't8', threadType: 'ai', title: 'Chimmy Draft Intel - Redraft Rumble (Archived)', lastMessageAt: minsAgo(60 * 24 * 90), unreadCount: 0, memberCount: 1, context: { showInDmList: true, archived: true, lastMessagePreview: 'That is a wrap. 15 picks in.', lastMessageCreatedAt: minsAgo(60 * 24 * 90) } },
        { id: 't4', threadType: 'group', title: 'Week 9 · vs Gridiron Gang', lastMessageAt: minsAgo(3), unreadCount: 3, memberCount: 2, context: { lastMessagePreview: 'you sure about benching Kincaid?', lastMessageCreatedAt: minsAgo(3), members: [person('u5', 'Gridiron Gang'), person(ME, 'You')] } },
        { id: 't5', threadType: 'group', title: 'Commish council', lastMessageAt: minsAgo(60 * 50), unreadCount: 0, memberCount: 3, context: { lastMessagePreview: 'vote closes tonight', lastMessageCreatedAt: minsAgo(60 * 50), members: [person('u3', 'Hail Mary U'), person('u4', 'Texan Two-Step'), person(ME, 'You')] } },
        { id: 't6', threadType: 'group', title: "Week 8 · vs Pinto's Bean Store", lastMessageAt: minsAgo(60 * 24 * 12), unreadCount: 0, memberCount: 2, context: { members: [person('u6', "Pinto's Bean Store"), person(ME, 'You')] } },
      ],
    }
  }
  if (url.includes('/api/discord/league')) {
    return { botConfigured: true, isCommissioner: true, missingPermissions: null, inviteUrl: null, channel: null }
  }
  return {}
}

if (typeof window !== 'undefined' && !(window as { __afCommsMock?: boolean }).__afCommsMock) {
  ;(window as { __afCommsMock?: boolean }).__afCommsMock = true
  const real = window.fetch.bind(window)
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    // The emoji list is static app data with no sign-in and no database: let the real route answer.
    if (url.includes('/api/') && !url.includes('/api/chat/emojis')) {
      const method = (init?.method ?? 'GET').toUpperCase()
      let body: unknown = null
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body)
        } catch {
          body = null
        }
      }
      if (listFails && url.endsWith('/api/shared/chat/threads')) {
        return new Response(JSON.stringify({ error: 'Messages are temporarily unavailable.' }), { status: 503 })
      }
      return new Response(JSON.stringify(respond(url, method, body)), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    return real(input, init)
  }
}

export default function CommsDrawerPreviewClient({
  tab, league, mode, unread, listFails: failList,
}: { tab: string; league: string; mode: string; unread: string; listFails: boolean }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    listFails = failList
    document.documentElement.dataset.mode = mode === 'light' ? 'light' : 'dark'
    setReady(true)
  }, [mode, failList])
  if (!ready) return null
  return (
    <SessionProvider session={{ user: { id: ME, name: 'You' }, expires: new Date(Date.now() + 864e5).toISOString() } as never}>
      <div className="af-core" style={{ minHeight: '100dvh', background: mode === 'light' ? '#f4f6fc' : '#0a0d11' }}>
        <div aria-hidden style={{ padding: 32, color: mode === 'light' ? '#5c6587' : '#3a4350', fontFamily: 'system-ui', fontSize: 14 }}>
          Sample page behind the chat panel
        </div>
        {/* The Music tab only drives the player, which the app mounts for signed-in people. */}
        <AppMusicDock alwaysShow />
        <CommsDrawer
          open
          onClose={() => {}}
          leagues={LEAGUES as never}
          pageLeagueId={league === 'none' ? null : league}
          chimmyTokenCost={10}
          initialTab={tab as CommsTab}
          userId={ME}
          tabCounts={
            unread === 'recaps'
              ? { league: 2, byLeague: { L2: 1 } }
              : { league: 4, chimmy: 1, huddle: 3, dms: 2, byLeague: { L2: 3, L3: 1 } }
          }
          unreadPlaces={UNREAD[unread]}
        />
      </div>
    </SessionProvider>
  )
}
