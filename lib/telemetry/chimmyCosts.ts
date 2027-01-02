// USD per million tokens, checked 2027-01-02. Standard inference, five-minute cache writes.
// https://platform.claude.com/docs/en/about-claude/pricing
// https://developers.openai.com/api/docs/pricing
// https://deepinfra.com/qwen
const rates = new Map<string, [number, number, number, number]>([
  ['anthropic/claude-opus-5', [5, 25, 0.5, 6.25]],
  ['anthropic/claude-sonnet-5', [2, 10, 0.2, 2.5]],
  ['anthropic/claude-sonnet-4-6', [3, 15, 0.3, 3.75]],
  ['anthropic/claude-haiku-4-5', [1, 5, 0.1, 1.25]],
  ['openai/gpt-4o-mini', [0.15, 0.60, 0.075, 0]],
  ['openai/gpt-4o', [2.50, 10, 1.25, 0]],
  ['huggingface/Qwen/Qwen3.5-9B:deepinfra', [0.1, 0.15, 0.1, 0]],
])

type Event = { tool: string | null; ok: boolean | null; meta: unknown }
type Bucket = { feature: string; model: string; calls: number; failed: number; measured: number; priced: number;
  input: number; output: number; cached: number; cost: number }

const tokens = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null

export function aggregateCosts(events: Event[]) {
  const buckets = new Map<string, Bucket>()
  for (const event of events) {
    if (!event.meta || typeof event.meta !== 'object') continue
    const data = event.meta as Record<string, unknown>
    if (data.kind !== 'llm_call' || typeof data.model !== 'string' || typeof data.provider !== 'string') continue
    const model = data.provider + '/' + data.model
    const feature = event.tool?.trim() || 'Unattributed'
    const key = JSON.stringify([feature, model])
    const row = buckets.get(key) ?? { feature, model, calls: 0, failed: 0, measured: 0, priced: 0,
      input: 0, output: 0, cached: 0, cost: 0 }
    buckets.set(key, row)
    row.calls++
    if (event.ok === false) row.failed++
    const input = tokens(data.inputTokens), output = tokens(data.outputTokens)
    if (input === null || output === null) continue
    const read = tokens(data.cacheReadTokens) ?? 0
    const write = tokens(data.cacheWriteTokens) ?? 0
    // Anthropic reports cache reads and writes separately. OpenAI includes cached tokens in input.
    const fresh = data.provider === 'anthropic' ? input : Math.max(0, input - read)
    row.measured++
    row.input += fresh + read + write
    row.output += output
    row.cached += read
    const price = rates.get(model.replace(/-\d{4}-?\d{2}-?\d{2}$/, ''))
    if (!price) continue
    row.priced++
    row.cost += (fresh * price[0] + output * price[1] + read * price[2] + write * price[3]) / 1e6
  }
  return [...buckets.values()].sort((a,b) => b.cost - a.cost || b.calls - a.calls)
}
