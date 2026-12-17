import type { PaperSourceMatch } from '#shared/types'

type PaperCandidate = PaperSourceMatch['candidates'][number]
export interface PaperSourceReview {
  first?: PaperSourceMatch
  second?: PaperSourceMatch
  candidate?: PaperCandidate
  state: 'confirmed' | 'different' | 'manual'
}

export function reviewPaperSources(first: PaperSourceMatch[], second: PaperSourceMatch[]): PaperSourceReview[] {
  const paired = new Map<number, number>()
  const used = new Set<number>()
  for (const key of ['matchKey', 'stemKey'] as const) {
    const remaining = new Map<string, number[]>()
    second.forEach((row, i) => {
      if (!row[key] || used.has(i)) return
      const indexes = remaining.get(row[key])
      if (indexes) indexes.push(i)
      else remaining.set(row[key], [i])
    })
    first.forEach((row, i) => {
      if (!row[key] || paired.has(i)) return
      const j = remaining.get(row[key])?.shift()
      if (j === undefined) return
      paired.set(i, j)
      used.add(j)
    })
  }
  const rows = first.map((a, i): PaperSourceReview => {
    const j = paired.get(i)
    const b = j === undefined ? undefined : second[j]
    if (!b || a.matchKey !== b.matchKey) return { first: a, second: b, state: 'different' }
    const left = a.candidates.length === 1 ? a.candidates[0] : undefined
    const right = b.candidates.length === 1 ? b.candidates[0] : undefined
    if (a.matchKey && a.exact && b.exact && left && right && left.id === right.id && left.version === right.version) {
      return { first: a, second: b, state: 'confirmed', candidate: left }
    }
    return { first: a, second: b, state: 'manual' }
  })
  second.forEach((row, i) => { if (!used.has(i)) rows.push({ second: row, state: 'different' }) })
  return rows
}
