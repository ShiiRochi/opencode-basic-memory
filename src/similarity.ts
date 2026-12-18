// Restatement and related-entry matching, copied from OpenChamber
// (MIT, (c) Bohdan Triapitsyn): agent-memory/runtime.ts.

const DUPLICATE_OVERLAP = 0.75
const DUPLICATE_MIN_TOKENS = 4
const RELATED_OVERLAP = 0.4
const RELATED_LIMIT = 3

export interface Comparable {
  readonly title: string
  readonly body: string
}

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "has",
  "have", "in", "into", "is", "it", "its", "not", "of", "on", "or", "that",
  "the", "their", "them", "they", "this", "to", "was", "were", "when", "with",
])

export function tokenize(text: string): Set<string> {
  const tokens = new Set<string>()
  for (const raw of String(text).toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < 3 || STOP_WORDS.has(raw)) continue
    tokens.add(raw)
  }
  return tokens
}

export function overlap(incoming: Set<string>, existing: Set<string>): number {
  if (incoming.size === 0) return 0
  let shared = 0
  for (const token of incoming) {
    if (existing.has(token)) shared += 1
  }
  return shared / incoming.size
}

export function findRestatement<E extends Comparable>(
  entries: readonly E[],
  title: string,
  body: string,
  useBodies = true,
): E | undefined {
  const lowerTitle = title.toLowerCase()
  const exact = entries.find((entry) => entry.title.toLowerCase() === lowerTitle)
  if (exact || !useBodies) return exact

  const incoming = tokenize(`${title} ${body}`)
  if (incoming.size < DUPLICATE_MIN_TOKENS) return undefined

  let best: E | undefined
  let bestScore = 0
  for (const entry of entries) {
    const score = overlap(incoming, tokenize(`${entry.title} ${entry.body}`))
    if (score >= DUPLICATE_OVERLAP && score > bestScore) {
      best = entry
      bestScore = score
    }
  }
  return best
}

export function findRelated<E extends Comparable>(
  entries: readonly E[],
  title: string,
  body: string,
): E[] {
  const incoming = tokenize(`${title} ${body}`)
  if (incoming.size < DUPLICATE_MIN_TOKENS) return []
  return entries
    .map((entry) => ({ entry, score: overlap(incoming, tokenize(`${entry.title} ${entry.body}`)) }))
    .filter(({ score }) => score >= RELATED_OVERLAP)
    .sort((left, right) => right.score - left.score)
    .slice(0, RELATED_LIMIT)
    .map(({ entry }) => entry)
}
