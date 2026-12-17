/** 两种答题版式切换时，用卷面中的题号恢复阅读位置。 */
export function usePaperPosition(onView?: (index: number) => void) {
  const paperRoot = ref<HTMLElement | null>(null)
  let jumpAfterDrawer: number | undefined

  function paperIndex() {
    const sections = paperRoot.value?.querySelectorAll<HTMLElement>('[data-paper-index]')
    if (!sections?.length) return
    const offset = Number.parseFloat(getComputedStyle(sections[0]!).scrollMarginTop)
    const section = Array.from(sections).find((section) => section.getBoundingClientRect().bottom > offset)
    return Number((section ?? sections[sections.length - 1])?.dataset.paperIndex)
  }

  function jumpToPaperQuestion(index: number, waitForDrawer = false) {
    if (waitForDrawer) { jumpAfterDrawer = index; return }
    const section = paperRoot.value?.querySelector<HTMLElement>(`[data-paper-index="${index}"]`)
    section?.focus({ preventScroll: true })
    section?.scrollIntoView({ block: 'start' })
  }

  function finishPaperJump() {
    if (jumpAfterDrawer === undefined) return
    jumpToPaperQuestion(jumpAfterDrawer)
    jumpAfterDrawer = undefined
  }

  if (onView) watch(paperRoot, (root, _old, onCleanup) => {
    if (!root) return
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.target instanceof HTMLElement) onView(Number(entry.target.dataset.paperIndex))
      }
    })
    root.querySelectorAll('[data-paper-index]').forEach((section) => observer.observe(section))
    onCleanup(() => observer.disconnect())
  }, { flush: 'post' })

  return { paperRoot, paperIndex, jumpToPaperQuestion, finishPaperJump }
}
