import { permanentRedirect } from 'next/navigation'

export default async function CommissionersPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>
}) {
  const query = new URLSearchParams()
  for (const [key,value] of Object.entries((await searchParams) ?? {})) {
    for (const part of Array.isArray(value) ? value : [value]) {
      if (part !== undefined) query.append(key,part)
    }
  }
  permanentRedirect('/' + (query.toString() ? '?' + query.toString() : '') + '#commissioners')
}
