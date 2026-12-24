/**
 * Clean up an Apple .p8 private key that has been through a copy and paste.
 *
 * Shared by every place that signs something for Apple with a key from an env var, so a value that
 * works for one of them works for all of them. Pure string work: it never decides whether the key
 * is any good, and a value it does not recognise comes back trimmed but otherwise as it was.
 */

const PEM_BEGIN = '-----BEGIN PRIVATE KEY-----'
const PEM_END = '-----END PRIVATE KEY-----'

/** The middle of a P-256 .p8 is about 200 characters. A Key ID or Team ID is 10. */
const BARE_KEY = /^[A-Za-z0-9+/]{100,}={0,2}$/

function toPem(base64: string): string {
  return [PEM_BEGIN, ...(base64.match(/.{1,64}/g) ?? []), PEM_END].join('\n')
}

/**
 * Accepts the key however it survived the trip into an env var: real newlines,
 * literal `\n`, Windows line endings, wrapping quotes, squashed onto one line,
 * or copied without its BEGIN and END lines.
 */
export function normalizePrivateKey(raw: string): string {
  let pem = raw.trim()
  if ((pem.startsWith('"') && pem.endsWith('"')) || (pem.startsWith("'") && pem.endsWith("'"))) {
    pem = pem.slice(1, -1).trim()
  }
  pem = pem.replace(/\\n/g, '\n').replace(/\r\n?/g, '\n')

  const begin = pem.indexOf(PEM_BEGIN)
  const end = pem.indexOf(PEM_END)
  if (begin === -1 && end === -1) {
    const bare = pem.replace(/\s+/g, '')
    return BARE_KEY.test(bare) ? toPem(bare) : pem
  }
  if (begin === -1 || end === -1 || end < begin) return pem

  return toPem(pem.slice(begin + PEM_BEGIN.length, end).replace(/\s+/g, ''))
}
