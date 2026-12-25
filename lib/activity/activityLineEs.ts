/**
 * The activity feed's own sentences, in Spanish.
 *
 * The server builds a line for each trade and roster move (`app/api/shared/activity`,
 * `lib/activity/sources/nativeLeagueActivity.ts`) and other screens read that English, so it is
 * translated where it is shown. Only those lines: a message or an announcement is somebody's own
 * words. A line with no Spanish here is shown as it arrived.
 */

const NOBODY: Record<string, string> = {
  'A manager': 'Un mánager',
  'A team': 'Un equipo',
  'a player': 'un jugador',
  'a draft pick': 'una selección del draft',
  'an asset': 'un activo',
}

const who = (name: string) => NOBODY[name] ?? name
const names = (list: string) => list.split(', ').map(who).join(', ')

/** The server cuts a long line with "…". When the cut falls inside the verb, the half word goes too. */
const CUT_VERB = /^(.+?) (?:g|ge|get|gets)?…$/

function tradeEs(line: string): string | null {
  if (line === 'Trade processed') return 'Intercambio completado'
  const between = /^Trade between (.+) and (.+)$/.exec(line)
  if (between) return `Intercambio entre ${who(between[1]!)} y ${who(between[2]!)}`
  const sides = line.split(' · ')
  const out: string[] = []
  for (const [i, side] of sides.entries()) {
    const gets = /^(.+?) gets (.+)$/.exec(side)
    if (gets) out.push(`${who(gets[1]!)} recibe ${names(gets[2]!)}`)
    else if (i > 0 && i === sides.length - 1 && side.endsWith('…')) out.push(side.replace(CUT_VERB, '$1…'))
    else return null
  }
  return out.join(' · ')
}

function moveEs(line: string): string | null {
  const claimed = /^(.+?) claimed (.+?)(?:, dropped (.+))?$/.exec(line)
  if (claimed) return `${who(claimed[1]!)} reclamó a ${names(claimed[2]!)}${claimed[3] ? ` y soltó a ${names(claimed[3])}` : ''}`

  const live = /^(Waiver claim|Free agent move): (.+)$/.exec(line)
  if (!live) return null
  const kind = live[1] === 'Waiver claim' ? 'Reclamo' : 'Agente libre'
  const added = /^(.+?) added (.+?)(?:, dropped (.+))?$/.exec(live[2]!)
  if (added) return `${kind}: ${who(added[1]!)} añadió a ${names(added[2]!)}${added[3] ? ` y soltó a ${names(added[3])}` : ''}`
  const dropped = /^(.+?) dropped (.+)$/.exec(live[2]!)
  if (dropped) return `${kind}: ${who(dropped[1]!)} soltó a ${names(dropped[2]!)}`
  const other = /^(.+) made a roster move$/.exec(live[2]!)
  return other ? `${kind}: ${who(other[1]!)} cambió su plantilla` : null
}

export function activityLineEs(type: string, line: string): string {
  if (type === 'trade') return tradeEs(line) ?? line
  if (type === 'waiver') return moveEs(line) ?? line
  return line
}
