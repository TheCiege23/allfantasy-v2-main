import { isEligibleForSlot, startingSlotTemplate } from './rosterSlots'
import { inferSlotLabel } from './positionLabels'
export type NativeAutoSubsAssignment={version:number;enabled:boolean;starters:string[];backups:Record<string,string>;updatedAt:string
  /** "Let Chimmy pick" (owner, 2026-11-30): a starter ruled OUT with no backup named gets Chimmy's pick from the bench. */
  chimmyPicks?:boolean}
/** League setting: the teams the commissioner switched AutoSubs off for. */
export const NATIVE_AUTOSUBS_BLOCKED_KEY='nativeAutoSubsBlockedRosterIds'
export function nativeAutoSubsBlocked(settings:unknown,rosterId:string):boolean{
  const s=settings&&typeof settings==='object'&&!Array.isArray(settings)?(settings as Record<string,unknown>)[NATIVE_AUTOSUBS_BLOCKED_KEY]:null
  return Array.isArray(s)&&s.includes(rosterId)
}
export const nativeAutoSubsKey=(leagueId:string,rosterId:string,season:number,week:number)=>`nativeAutoSubs:${JSON.stringify([leagueId,rosterId,season,week])}`
export const definiteInactive=(s:string|null)=>['OUT','INACTIVE','SCRATCHED','SCRATCH','RULED_OUT'].includes((s??'').trim().toUpperCase().replace(/\s+/g,'_'))
export function freshAutoSubsEvidence(p:{source:string;fetchedAt:Date;expiresAt:Date},now:number):boolean {
  return ['sleeper','rolling_insights','rolling-insights','api-sports','api_sports','thesportsdb','espn'].includes(p.source.toLowerCase()) && p.fetchedAt.getTime()<=now && now-p.fetchedAt.getTime()<=30*60_000 && p.expiresAt.getTime()>now
}

/**
 * May this position start in this AutoSubs slot? Sport-aware, and tolerant of the numbered labels a repeated slot
 * gets ("RB2" is an RB slot). A slot named after a position always takes that position — a native daily-sport
 * roster has no stored slot names, so its slots ARE the starters' positions, as the lineup screen shows them.
 *
 * 🛑 BEFORE 2026-11-30 THE CHECK WAS `isEligibleForSlot(label, position)` WITH NO SPORT, so NBA/NHL/MLB slots
 * never matched anything, and a numbered NFL slot ("RB2") matched nothing either: AutoSubs could only ever run on
 * a single, unnumbered NFL slot. The lineup save still validates every swap against the league's template.
 */
export function autoSubsSlotEligible(sport:string|null|undefined,slotLabel:string|null|undefined,position:string|null|undefined):boolean{
  const slot=String(slotLabel??'').trim().toUpperCase().replace(/\d+$/,''),pos=String(position??'').trim().toUpperCase()
  if(!slot||!pos)return false
  return isEligibleForSlot(slot,pos,sport)||slot===pos
}
/** The slot names AutoSubs use: the league's configured slots, else its roster positions, else each starter's position. */
export function autoSubsSlotLabels(configured:readonly string[],settings:unknown,starterPositions:readonly (string|null|undefined)[]):string[]{
  const template=startingSlotTemplate(settings)
  return starterPositions.map((pos,i)=>configured[i]??template?.[i]??inferSlotLabel(pos??null,i))
}
