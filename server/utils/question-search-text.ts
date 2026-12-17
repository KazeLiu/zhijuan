export function compactQuestionText(text: string): string {
  return text.normalize('NFC').replace(/\{\{\s*b?\d+\s*\}\}|[\s_＿()（）]+/gu, '')
}
