import { conversionFields, type ConversionField, type ConversionQuestion, type ConversionRow } from '#shared/utils/question-conversion'

export interface ConversionReviewRow {
  id: string
  first?: ConversionRow
  second?: ConversionRow
  current: ConversionRow | null
  differences: ConversionField[]
  pending: boolean
}

export function conversionPreview(row?: ConversionRow | null): ConversionQuestion {
  return row?.normalized ?? row?.question ?? {}
}

function comparable(value: unknown) {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
  })
}

function matchText(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/gu, ' ') : ''
}

function matchKeys(question: ConversionQuestion) {
  const scenario = typeof question.material === 'string' || Array.isArray(question.question)
  const text = matchText(scenario ? question.material : question.question)
  const details = scenario ? question.question : question.options
  const stem = text ? comparable([scenario, text]) : ''
  const detailTexts = Array.isArray(details) ? details.map(matchText) : []
  const detail = detailTexts.length && detailTexts.every(Boolean) ? comparable([scenario, detailTexts]) : ''
  return { exact: stem || detail ? comparable(question) : '', identity: stem && detail ? comparable([stem, detail]) : '', stem, detail }
}

export function reviewConversions(first: ConversionRow[], second: ConversionRow[]): ConversionReviewRow[] {
  const firstKeys = first.map((row) => matchKeys(conversionPreview(row)))
  const secondKeys = second.map((row) => matchKeys(conversionPreview(row)))
  const partners = new Map<number, number>()
  const pairedSecond = new Set<number>()

  function pairBy(field: keyof ReturnType<typeof matchKeys>) {
    function group(keys: ReturnType<typeof matchKeys>[], paired: ReadonlyMap<number, number> | ReadonlySet<number>) {
      const groups = new Map<string, number[]>()
      keys.forEach((entry, index) => {
        const key = entry[field]
        if (!key || paired.has(index)) return
        const group = groups.get(key)
        if (group) group.push(index)
        else groups.set(key, [index])
      })
      return groups
    }
    const right = group(secondKeys, pairedSecond)
    for (const [key, a] of group(firstKeys, partners)) {
      const b = right.get(key)
      // 只有完全相同的重复项可以按出现次数配对，其余只配对唯一候选。
      if (!b || (field !== 'exact' && (a.length !== 1 || b.length !== 1))) continue
      for (let i = 0; i < Math.min(a.length, b.length); i++) {
        partners.set(a[i]!, b[i]!)
        pairedSecond.add(b[i]!)
      }
    }
  }

  pairBy('exact')
  pairBy('identity')
  pairBy('stem')
  pairBy('detail')

  const rows: ConversionReviewRow[] = first.map((a, index) => {
    const partner = partners.get(index)
    const b = partner === undefined ? undefined : second[partner]
    const left = conversionPreview(a)
    const right = conversionPreview(b)
    const differences = b ? conversionFields.filter((field) => comparable(left[field]) !== comparable(right[field])) : []
    return { id: `first-${index}`, first: a, second: b, current: a, differences, pending: !b || differences.length > 0 }
  })
  second.forEach((row, index) => {
    if (!pairedSecond.has(index)) rows.push({ id: `second-${index}`, second: row, current: row, differences: [], pending: true })
  })
  return rows
}

export function displayConversionField(field: ConversionField, value: unknown, type?: unknown): string {
  if (value === undefined || value === null || value === '') return field === 'answer' ? '待补' : '—'
  if (typeof value === 'boolean' && field === 'answer') return value ? '正确' : '错误'
  if (typeof value === 'string' && field === 'question' && type === '填空题') {
    return value.replace(/([（(])\s*(?:_{2,}|\{\{\s*b?\d+\s*\}\})\s*([）)])|\{\{\s*b?\d+\s*\}\}/gu,
      (_blank, open?: string, close?: string) => open && close ? `${open}${close}` : '____')
  }
  if (!Array.isArray(value)) return typeof value === 'object' ? JSON.stringify(value) : String(value)
  const itemText = (item: unknown) => item === null ? '待补' : String(item)
  const optionsText = (options: unknown[]) => options.map((item, i) => `${String.fromCharCode(65 + i)}. ${itemText(item)}`).join('\n')
  if (field === 'options') {
    if (Array.isArray(value[0])) return value.map((item, i) => `${i + 1}.\n${Array.isArray(item) ? optionsText(item) : itemText(item)}`).join('\n')
    return optionsText(value) || '—'
  }
  if (field === 'answer' && type === '多选题') return value.map(itemText).join('、') || '待补'
  if (field === 'question' || field === 'answer') return value.map((item, i) => `${i + 1}. ${itemText(item)}`).join('\n') || '—'
  return JSON.stringify(value)
}
