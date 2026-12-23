import { beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { sgCatalogRows } from '@/lib/survivor-guillotine/providerCatalog'
import { sgNbaDateAwaitingTipoff, sgNflWeekAwaitingKickoff, sgScheduleRows } from '@/lib/survivor-guillotine/providerSchedule'
import { sgNflSnapshotRows } from '@/lib/survivor-guillotine/providerNflSnapshot'
import { officialNbaSchedule } from '@/lib/survivor-guillotine/providerNbaOfficial'
const ids = new Map([['1','KC'],['2','BUF']])
const game = { season_type:'Regular Season',season:2026,game_ID:'g',game_time:'2026-10-25T17:00:00Z',home_team_ID:1,away_team_ID:2,week:7,status:'Final' }
describe('live provider normalization', () => {
 it('admits the provider’s NBA Cup quarterfinal and excludes its championship with the same label', () => {
  const quarterfinal = { ...game, game_ID: '20261204-17-5', game_time: '2026-12-05T00:00:00Z', season_type: 'In-Season Tournament' }
  const championship = { ...quarterfinal, game_ID: 'cup-final', game_time: '2026-12-12T01:00:00Z' }
  const regular = { ...game, game_ID: 'regular' }
  const teams = new Map([['1', 'ATL'], ['2', 'PHI']])
  const official = (gameId: string, gameDateTimeUTC: string) => ({
   gameId, gameDateTimeUTC, homeTeam: { teamId: 1, teamTricode: 'ATL' }, awayTeam: { teamId: 2, teamTricode: 'PHI' },
  })
  const schedule = officialNbaSchedule({ leagueSchedule: { seasonYear: '2026-27', gameDates: [{ games: [
   official('0022601202', quarterfinal.game_time), official('0062600001', championship.game_time),
  ] }] } }, 2026, true)
  expect(sgScheduleRows('NBA', 2026, [quarterfinal, championship, regular], teams, x => x, schedule).map(row => row.externalId))
   .toEqual([quarterfinal.game_ID, regular.game_ID])
  expect(() => sgScheduleRows('NBA', 2026, [{ ...quarterfinal, game_time: '2026-12-05T01:00:00Z' }], teams, x => x, schedule))
   .toThrow('SCHEDULE_GAME_MISMATCH')
 })
 it('omits a future unassigned NBA Cup slot while validating published matchups', () => {
  const teams = new Map([['1', 'ATL'], ['2', 'PHI']])
  const now = new Date('2026-12-08T05:30:00Z')
  const cupSlot = {
   ...game, game_ID: '20261211-nba-cup-slot', game_time: '2026-12-12T01:00:00Z',
   season_type: 'In-Season Tournament', status: 'scheduled', home_team_ID: null, away_team_ID: null,
  }
  expect(sgScheduleRows('NBA', 2026, [game, cupSlot], teams, x => x, [], now).map(row => row.externalId)).toEqual(['g'])
  for (const invalid of [
   { ...cupSlot, season_type: 'Regular Season' },
   { ...cupSlot, game_time: '2026-12-07T01:00:00Z' },
   { ...cupSlot, status: 'Final' },
   { ...cupSlot, home_team_ID: 1 },
  ]) {
   expect(() => sgScheduleRows('NBA', 2026, [game, invalid], teams, x => x, [], now))
    .toThrow('Provider schedule has an unresolved game or team')
  }
 })
 it('waits for a known future NBA slate, while unknown, started, and final slates still fetch',()=>{
  const [future]=sgScheduleRows('NBA',2026,[{...game,status:'Scheduled'}],ids,x=>x)
  const before=new Date('2026-10-25T16:00:00Z'),after=new Date('2026-10-25T18:00:00Z')
  expect(sgNbaDateAwaitingTipoff([future],'2026-10-25',before)).toBe(true)
  expect(sgNbaDateAwaitingTipoff([future],'2026-10-25',after)).toBe(false)
  expect(sgNbaDateAwaitingTipoff([future],'2026-10-24',before)).toBe(false)
  expect(sgNbaDateAwaitingTipoff([{...future,status:'final'}],'2026-10-25',before)).toBe(false)
 })
 it('waits only for a known future NFL slate, never an unknown or started slate',()=>{
  const [future]=sgScheduleRows('NFL',2026,[{...game,status:'Scheduled'}],ids,x=>x)
  const before=new Date('2026-10-25T16:00:00Z'),after=new Date('2026-10-25T18:00:00Z')
  expect(sgNflWeekAwaitingKickoff([future],before)).toBe(true)
  expect(sgNflWeekAwaitingKickoff([future],after)).toBe(false)
  expect(sgNflWeekAwaitingKickoff([],before)).toBe(false)
  expect(sgNflWeekAwaitingKickoff([{...future,status:'final'}],before)).toBe(false)
 })
 it('still waits for an unplayed NFL week when a moved game left its old row behind',()=>{
  const moved={...game,game_ID:'old',game_time:'2026-10-25T13:00:00Z',status:'replaced'}
  const slate=sgScheduleRows('NFL',2026,[{...game,status:'Scheduled'},moved],ids,x=>x)
  expect(slate.map(row=>row.status)).toEqual(['scheduled','cancelled'])
  const before=new Date('2026-10-25T16:00:00Z'),after=new Date('2026-10-25T18:00:00Z')
  expect(sgNflWeekAwaitingKickoff(slate,before)).toBe(true)
  expect(sgNflWeekAwaitingKickoff(slate,after)).toBe(false)
  // Only dead rows: nothing says a game is still to come, so the week is fetched as before.
  expect(sgNflWeekAwaitingKickoff([slate[1]],before)).toBe(false)
  // An unrecognised status is not a dead row.
  expect(sgNflWeekAwaitingKickoff([slate[0],{...slate[1],status:'unknown'}],before)).toBe(false)
 })
 it('keeps NFL offense aggregates out of player and defense scoring while preserving sparse measured zeroes', () => {
  const lines=sgNflSnapshotRows(new Map<string, unknown>([['TEAM_KC',{pass_yd:300}],['KC',{sack:2,pts_allow_0:1}],['123',{pass_yd:300,pass_td:2}],['124',{gms_active:1,gp:1,pos_rank_ppr:999}]]))
  expect(lines.map(x=>x.playerId)).toEqual(['nfl:def:KC','123','124'])
  expect(lines[0].stats).toMatchObject({def_sack:2,def_points_allowed:0})
  expect(lines[1].stats).toMatchObject({pass_yds:300,pass_td:2})
  expect(lines[2].stats).toEqual({provider_stat_row:1})
 })
 it.each([new Map(),new Map([['123',null]]),new Map([['WR-guess',{rec:1}]]),new Map([['123',{label:'unmeasured'}]])])('rejects missing or malformed stat identities and measurements', payload=>{
  expect(()=>sgNflSnapshotRows(payload as ReadonlyMap<string,unknown>)).toThrow()
 })
 it('uses provider-specific profile IDs and honors explicit inactive flags despite stale Active text',()=>{
  expect(sgCatalogRows('NFL',{'167':{player_id:'167',full_name:'Tom Brady',position:'QB',team:null,active:false,status:'Active'}})[0]).toMatchObject({externalId:'sleeper:167',sleeperId:'167',status:'Inactive',source:'sleeper'})
  expect(sgCatalogRows('NBA',[{player_id:167,player:'NBA Player',position:'PG',team:{id:1,team:'Boston Celtics'}}])[0]).toMatchObject({externalId:'167',sleeperId:null,team:'Boston Celtics',source:'rolling_insights'})
 })
 it('excludes preseason and playoffs from the regular scoring/lock schedule',()=>{
  const result=sgScheduleRows('NFL',2026,[{...game,game_ID:'hof',season_type:'HOF'},{...game,game_ID:'pre',season_type:'Preseason'},game,{...game,game_ID:'post',season_type:'WILD CARD'}],ids,x=>x)
  expect(result).toHaveLength(1);expect(result[0]).toMatchObject({externalId:'g',week:7,status:'final'})
 })
 it.each([{season:2025},{away_team_ID:999},{season_type:'Unannounced Format'},{week:19},{game_time:'bad'}])('rejects a mismatched schedule instead of certifying it: %j',invalid=>{
  expect(()=>sgScheduleRows('NFL',2026,[{...game,...invalid}],ids,x=>x)).toThrow()
 })
})
