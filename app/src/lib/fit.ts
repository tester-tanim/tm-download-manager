import { currentMonitor, getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";

/**
 * Keeps this window exactly as tall as `content`, whatever the language and the interface size:
 * nothing is squeezed and nothing is left empty. It never grows past the screen; the page then
 * scrolls. Returns a function that stops it.
 */
export function fitWindow(content: HTMLElement): () => void {
  const win = getCurrentWindow();
  let busy = false;
  let again = false;

  const fit = async () => {
    const [inner, outer, at, monitor] = await Promise.all([
      win.innerSize(),
      win.outerSize(),
      win.outerPosition(),
      currentMonitor(),
    ]);
    if (!inner.width || !window.innerWidth) return; // minimized
    // Pixels of the screen for one of the page: the screen's scale and the page's zoom.
    const scale = inner.width / window.innerWidth;
    const frame = outer.height - inner.height;
    const area = monitor?.workArea;
    const wanted = Math.ceil(content.getBoundingClientRect().height * scale);
    const height = area ? Math.min(wanted, area.size.height - frame) : wanted;
    if (Math.abs(height - inner.height) < 2) return;
    await win.setSize(new PhysicalSize(inner.width, height));
    const over = area ? at.y + height + frame - (area.position.y + area.size.height) : 0;
    if (over > 0) await win.setPosition(new PhysicalPosition(at.x, at.y - over));
  };

  const ask = async () => {
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    do {
      again = false;
      await fit().catch((e: unknown) => console.warn("window size", e));
    } while (again);
    busy = false;
  };

  const watch = new ResizeObserver(() => void ask());
  watch.observe(content);
  return () => watch.disconnect();
}
