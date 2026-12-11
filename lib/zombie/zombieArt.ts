/** Player-facing artwork. Keys without a custom illustration retain their original icon. */
const portraits: Record<string, string> = {
  whisperer: 'status-whisperer',
  'char-whisperer': 'status-whisperer',
  'char-survivor': 'status-survivor',
  'char-zombie': 'status-zombie',
  'char-turning': 'turn',
  'char-bitten': 'turn',
  'status-revived': 'status-survivor',
  'serum-shield': 'serum',
  'serum-revive': 'serum',
}

const illustrations = new Set([
  'status-whisperer', 'status-zombie', 'status-survivor', 'serum',
  'weapon-knife', 'weapon-axe', 'weapon-bow', 'weapon-gun', 'weapon-bomb',
  'ambush', 'turn', 'char-revived', 'bash', 'maul', 'horde',
])

export function zombieArt(key: string): string {
  const name = portraits[key] ?? key
  return '/zombie/art/' + name + (illustrations.has(name) ? '.webp' : '.svg')
}

/** The same badge/item artwork resized in /zombie/art/v2 (lib/zombie/zombie-visual-system.ts explains why). */
const sized: Record<string, string> = {
  'status-whisperer': 'role_whisperer', 'status-zombie': 'role_zombie', 'status-survivor': 'role_survivor',
  serum: 'item_serum', 'weapon-knife': 'item_knife', 'weapon-axe': 'item_axe', 'weapon-bow': 'item_bow',
  'weapon-gun': 'item_gun', 'weapon-bomb': 'item_bomb',
}
const sizedScenes: Record<string, string> = {
  ambush: 'event_ambush', turn: 'event_infection', 'char-revived': 'event_revival', bash: 'event_bashing',
  maul: 'event_mauling', horde: 'event_horde_victory',
}

/**
 * A small (icon-sized) copy of `zombieArt(key)`: the 64/128/256 px badge or item, or the 768 px scene. Use this for
 * anything drawn under ~120 px; the originals are 1024-1536 px. Keys with no illustration fall back to zombieArt.
 */
export function zombieIcon(key: string, size: 64 | 128 | 256 = 128): string {
  const name = portraits[key] ?? key
  if (sized[name]) return '/zombie/art/v2/' + sized[name] + '-' + size + '.webp'
  if (sizedScenes[name]) return '/zombie/art/v2/' + sizedScenes[name] + '-768.webp'
  return zombieArt(key)
}
