import type { PaperLayout } from '../types/paper'

export const PAPER_FONT_STACKS: Record<PaperLayout['font'], string> = {
  宋体: '"SimSun", "宋体", "Songti SC", "Noto Serif CJK SC", serif',
  微软雅黑: '"Microsoft YaHei", "微软雅黑", "PingFang SC", sans-serif',
  等线: '"DengXian", "等线", "PingFang SC", sans-serif',
  黑体: '"SimHei", "黑体", "Heiti SC", sans-serif',
}

/** A4 可用宽度换算为全角字宽；留出缩进和字体差异的空间。 */
export function arrangePaperOptions(options: readonly string[], layout: PaperLayout): string[] {
  const capacity = Math.floor((210 - 2 * layout.margin - 12) * 72 / 25.4 / layout.fontSize * 2)
  const lines: string[] = []
  let current = ''
  let width = 0
  for (const option of options) {
    const size = [...option].reduce((sum, char) => sum + (/[\u0020-\u007e]/u.test(char) ? 1 : 2), 0)
    if (option.includes('\n') || size > capacity) {
      if (current) lines.push(current)
      lines.push(option)
      current = ''; width = 0
    } else if (current && width + 4 + size <= capacity) {
      current += '　　' + option
      width += 4 + size
    } else {
      if (current) lines.push(current)
      current = option
      width = size
    }
  }
  if (current) lines.push(current)
  return lines
}
