export function compactBlankText(input: string): string {
  return input.normalize('NFC').trim().replace(/\s+/gu, ' ')
}

/** 填空比较不区分大小写；历史 caseSensitive 标志不参与判分。 */
export function normalizeBlank(input: string): string {
  return compactBlankText(input).toLowerCase()
}
