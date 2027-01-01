import { reviewRounds } from './pickReview'
import type { SleeperBoard } from './sleeperBoard'
import { readRoundNoticeSettings, liveRookieOrderRaw } from './roundNotices'

export type SleeperShare = {
  version?: string
  season: number
  url: string
  announcement: string
  graphic: string
  shared: boolean
  reminders: boolean
  canManage: boolean
}

export function shareState(settings: unknown, season: number) {
  const state = (settings as {sleeperRookieShare?:{season?:number;sharedAt?:string;lastSent?:string}} | null)?.sleeperRookieShare
  const current = state?.season === season ? state : undefined
  const live = liveRookieOrderRaw(settings)
  const reminders = readRoundNoticeSettings(settings).notify && live.enabled !== false
  return {shared:!!current?.sharedAt, lastSent:current?.lastSent, reminders}
}

export function readyForReminder(settings:unknown, season:number, now:number) {
  const state = shareState(settings,season)
  return state.reminders && !state.shared && (!state.lastSent || Date.parse(state.lastSent) <= now - 86400000)
}

const clean = (s:string) => s.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim()
const escape = (s:string) => clean(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
const short = (s:string,n:number) => Array.from(s).length>n ? Array.from(s).slice(0,n-1).join('')+'…' : s
const teamLabel = (s:string,n:number) => escape(short(s.length>n?s.replace(/\s+\(@[^()]+\)$/,''):s,n))

// Generate the image without loading third-party avatars or a headless browser on the worker.
export function prepareSleeperShare(board:SleeperBoard, external:string, settings:unknown, canManage:boolean): SleeperShare | null {
  if (!board.completed || !/^\d+$/.test(external) || !board.rows.length || board.rows.some(r=>r.pending)) return null
  const {picks,known} = reviewRounds(board.review)
  if (!known || !picks.length || !board.ownershipKnown) return null
  const {season,review} = board
  const auction = review.format === 'auction'
  const format = auction ? 'Auction • original draft rights' : review.format === 'snake' ? 'Snake • even rounds reverse' : 'Linear • same order every round'
  const title = clean(board.leagueName)+' · '+(season+1)+' rookie draft'
  const rights = picks.flat().filter(p=>p.traded && p.round>1)
  const lines = [
    '🏆 '+title+' · FINAL', format+' · '+review.rounds+' rounds',
    board.rule, '', auction?'Round 1 rights':'Round 1 · original team → current owner',
    ...picks[0].map(p=>p.label+'  '+clean(p.team.name)+(p.traded?' → '+clean(p.owner!.name):'')),
    ...(rights.length ? ['', 'Later-round trades', ...rights.map(p=>p.label+'  '+clean(p.team.name)+' → '+clean(p.owner!.name))] : []),
    '', 'AllFantasy.ai',
  ]
  const rows = [
    ...picks[0].map(p=>({label:p.label,name:p.team.name,owner:p.traded?p.owner!.name:''})),
    ...rights.map(p=>({label:p.label,name:p.team.name,owner:p.owner!.name})),
  ]
  const height = 268+rows.length*74+(rights.length?60:0)
  const graphic = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="'+height+'" viewBox="0 0 1080 '+height+'" font-family="Arial,sans-serif" fill="#f2f9ff">',
    '<rect width="1080" height="'+height+'" fill="#071624"/>',
    '<text x="38" y="55" font-size="30" font-weight="700" fill="#67e8f9">AllFantasy.ai</text>',
    '<text x="1040" y="55" text-anchor="end" font-size="27" fill="#78efbe">FINAL  /  '+(season+1)+' ROOKIE DRAFT</text>',
    '<text x="38" y="127" font-size="49" font-weight="700">'+escape(short(board.leagueName,29))+'</text>',
    '<text x="38" y="182" font-size="27" fill="#b6cce3">'+format+' • '+review.rounds+' rounds</text>',
    ...rows.map((r,i)=>{
      const later=i>=picks[0].length
      const y=215+i*74+(later?60:0)
      return (i===picks[0].length?'<text x="38" y="'+(y-23)+'" font-size="25" fill="#67e8f9">LATER-ROUND TRADES</text>':'')+
        '<g transform="translate(30 '+y+')"><rect width="1020" height="68" rx="10" fill="#10283e"/>'+
        '<text x="18" y="44" font-size="29" font-weight="700" fill="'+(i<3?'#ffcc73':'#67e8f9')+'">'+r.label+'</text>'+
        '<text x="122" y="44" font-size="27">'+teamLabel(r.name,r.owner?23:48)+'</text>'+
        (r.owner?'<text x="566" y="44" font-size="27" fill="#78efbe">→ '+teamLabel(r.owner,22)+'</text>':'')+'</g>'
    }),'</svg>',
  ].join('')
  const {shared,reminders}=shareState(settings,season)
  return {season,url:'https://sleeper.com/leagues/'+external+'/league',announcement:lines.join('\n'),graphic,shared,reminders,canManage}
}
