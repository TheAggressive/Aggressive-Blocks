/** True when the page cannot scroll down any further. */
export const isAtScrollEnd = (
  scrollTop: number,
  viewportHeight: number,
  scrollHeight: number
): boolean => scrollTop + viewportHeight >= scrollHeight - 1;

export function isPageEnd(): boolean {
  const scroller = document.scrollingElement ?? document.documentElement;
  return isAtScrollEnd(
    scroller.scrollTop,
    window.innerHeight,
    scroller.scrollHeight
  );
}

const checks = new Set<() => void>();
let frame = 0;

export function schedulePageEndCheck(): void {
  if (frame || !checks.size) return;

  frame = window.requestAnimationFrame(() => {
    frame = 0;
    if (isPageEnd()) checks.forEach(check => check());
  });
}

/** Share scroll events and page geometry across all mounted blocks. */
export function observePageEnd(check: () => void): () => void {
  if (checks.size === 0) {
    window.addEventListener('scroll', schedulePageEndCheck, { passive: true });
  }
  checks.add(check);

  return () => {
    if (checks.delete(check) && checks.size === 0) {
      window.removeEventListener('scroll', schedulePageEndCheck);
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
    }
  };
}
