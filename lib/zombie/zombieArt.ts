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
