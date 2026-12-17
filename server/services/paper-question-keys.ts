export function paperText(text: string): string {
  return text.normalize('NFC').trim()
    .replace(/^(?:第\s*\d+\s*题\s*[.．、：:]?|[（(]\s*\d+\s*[）)]|\d+\s*[.．、:：)）](?!\d))\s*/u, '')
    .replace(/（/gu, '(').replace(/）/gu, ')')
    .replace(/\(\s*(?:_{2,}|\{\{\s*b?\d+\s*\}\})?\s*\)|_{2,}|\{\{\s*b?\d+\s*\}\}/gu, '____')
    .replace(/\s+/gu, ' ').replace(/(?<=\p{Script=Han}) | (?=\p{Script=Han})/gu, '')
}

export function paperQuestionKey(stem: string, options: readonly string[]): string {
  return JSON.stringify([paperText(stem), options.map(paperText).sort()])
}
