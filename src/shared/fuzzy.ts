/**
 * Tiny fuzzy matcher for the command palette. Pure and shared (renderer + tests).
 * Returns -1 when `query` is not a subsequence of `text`, otherwise a score (higher = better).
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().trim()
  if (!q) return 0
  const t = text.toLowerCase()

  const exact = t.indexOf(q)
  if (exact >= 0) {
    // Whole-substring hits beat scattered matches; earlier and word-aligned is better.
    const wordStart = exact === 0 || /[\s:_\-./]/.test(t[exact - 1])
    return 1000 - exact * 2 + (wordStart ? 200 : 0) - (t.length - q.length) * 0.5
  }

  let score = 0
  let ti = 0
  let streak = 0
  for (const ch of q) {
    const found = t.indexOf(ch, ti)
    if (found < 0) return -1
    const consecutive = found === ti
    streak = consecutive ? streak + 1 : 0
    const wordStart = found === 0 || /[\s:_\-./]/.test(t[found - 1])
    score += 10 + streak * 6 + (wordStart ? 12 : 0) - Math.min(found - ti, 8)
    ti = found + 1
  }
  return score - t.length * 0.2
}

export interface Rankable {
  title: string
  group: string
  keywords: string
}

/** Filters and sorts items by fuzzy score on "group title keywords". Empty query keeps original order. */
export function rank<T extends Rankable>(query: string, items: readonly T[], limit = 60): T[] {
  const q = query.trim()
  if (!q) return items.slice(0, limit)
  const scored: { item: T; score: number }[] = []
  for (const item of items) {
    const titleScore = fuzzyScore(q, item.title)
    const hay = fuzzyScore(q, `${item.group} ${item.title} ${item.keywords}`)
    const score = Math.max(titleScore >= 0 ? titleScore + 50 : -1, hay)
    if (score >= 0) scored.push({ item, score })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.item)
}
