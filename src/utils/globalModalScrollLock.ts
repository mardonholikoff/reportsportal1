/**
 * Global modal scroll lock for mobile, tablet, and desktop.
 *
 * Whenever any `.fixed.inset-0` modal/overlay is visible in the DOM:
 * 1. Locks background `html`/`body` scrolling (preserving scroll position & desktop scrollbar width).
 * 2. Stops wheel and touchmove scroll chaining on backdrops, fixed headers, and scroll boundaries
 *    while allowing smooth vertical/horizontal scrolling inside the topmost open modal.
 * 3. Restores normal page scrolling automatically as soon as all modals close.
 */

let installed = false;
let isLocked = false;
let ownedFixedLock = false;
let savedScrollY = 0;
let rafId: number | null = null;
let lastTouchX = 0;
let lastTouchY = 0;

interface SavedBodyStyles {
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
}

let savedStyles: SavedBodyStyles | null = null;

function parseZIndex(el: HTMLElement): number {
  const z = window.getComputedStyle(el).zIndex;
  const n = Number.parseInt(z, 10);
  return Number.isFinite(n) ? n : 0;
}

function getVisibleModalOverlays(): HTMLElement[] {
  const candidates = document.querySelectorAll<HTMLElement>('.fixed.inset-0');
  const visible: HTMLElement[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const el = candidates[i];
    if (!el.isConnected) continue;
    if (el.closest('#reja-print-portal-root')) continue;
    if (el.getAttribute('aria-hidden') === 'true') continue;

    const style = window.getComputedStyle(el);
    if (
      style.position !== 'fixed' ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.pointerEvents === 'none' ||
      style.opacity === '0'
    ) {
      continue;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    if (parseZIndex(el) < 50) continue;

    visible.push(el);
  }

  return visible;
}

function getTopmostOverlay(overlays: HTMLElement[]): HTMLElement | null {
  if (overlays.length === 0) return null;
  let best = overlays[0];
  let bestZ = parseZIndex(best);

  for (let i = 1; i < overlays.length; i++) {
    const el = overlays[i];
    const z = parseZIndex(el);
    if (z >= bestZ) {
      best = el;
      bestZ = z;
    }
  }

  return best;
}

function isScrollableAxis(el: HTMLElement, axis: 'x' | 'y'): boolean {
  const style = window.getComputedStyle(el);
  const ov = axis === 'y' ? style.overflowY : style.overflowX;
  if (ov !== 'auto' && ov !== 'scroll' && ov !== 'overlay') return false;
  return axis === 'y'
    ? el.scrollHeight > el.clientHeight + 1
    : el.scrollWidth > el.clientWidth + 1;
}

function canScrollInDirection(el: HTMLElement, axis: 'x' | 'y', delta: number): boolean {
  if (!isScrollableAxis(el, axis)) return false;
  if (delta === 0) return true;

  if (axis === 'y') {
    if (delta < 0) return el.scrollTop > 0;
    return el.scrollTop + el.clientHeight < el.scrollHeight - 1;
  }

  if (delta < 0) return el.scrollLeft > 0;
  return el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}

function canScrollWithinOverlay(
  target: EventTarget | null,
  overlay: HTMLElement,
  dx: number,
  dy: number
): boolean {
  if (!(target instanceof Node)) return false;
  if (!overlay.contains(target)) return false;

  const startEl = target instanceof HTMLElement ? target : target.parentElement;
  if (!startEl) return false;

  const preferY = Math.abs(dy) >= Math.abs(dx);
  let node: HTMLElement | null = startEl;

  while (node) {
    if (preferY) {
      if (dy !== 0 && canScrollInDirection(node, 'y', dy)) return true;
      if (dx !== 0 && Math.abs(dx) > 4 && canScrollInDirection(node, 'x', dx)) return true;
    } else {
      if (dx !== 0 && canScrollInDirection(node, 'x', dx)) return true;
      if (dy !== 0 && Math.abs(dy) > 4 && canScrollInDirection(node, 'y', dy)) return true;
    }

    if (node === overlay) break;
    node = node.parentElement;
  }

  return false;
}

function handleWheel(e: WheelEvent): void {
  if (e.ctrlKey) return;
  const overlays = getVisibleModalOverlays();
  if (overlays.length === 0) return;

  const topOverlay = getTopmostOverlay(overlays);
  if (!topOverlay) return;

  if (!canScrollWithinOverlay(e.target, topOverlay, e.deltaX, e.deltaY)) {
    if (e.cancelable) e.preventDefault();
  }
}

function handleTouchStart(e: TouchEvent): void {
  if (e.touches.length !== 1) return;
  lastTouchX = e.touches[0].clientX;
  lastTouchY = e.touches[0].clientY;
}

function handleTouchMove(e: TouchEvent): void {
  if (e.touches.length !== 1) return;
  const target = e.target;
  if (target instanceof HTMLInputElement && target.type === 'range') return;

  const touch = e.touches[0];
  const dx = lastTouchX - touch.clientX;
  const dy = lastTouchY - touch.clientY;
  lastTouchX = touch.clientX;
  lastTouchY = touch.clientY;

  if (dx === 0 && dy === 0) return;

  const overlays = getVisibleModalOverlays();
  if (overlays.length === 0) return;

  const topOverlay = getTopmostOverlay(overlays);
  if (!topOverlay) return;

  // Never cancel touchmove inside modal card content — `body { position: fixed }`
  // already locks the background page 100%, and cancelling touchmove on iOS/Android
  // kills native momentum scrolling inside tables and nested containers.
  const isOutsideModal = !(target instanceof Node) || !topOverlay.contains(target);
  const isDirectBackdrop = target === topOverlay && !isScrollableAxis(topOverlay, 'y');

  if (isOutsideModal || isDirectBackdrop) {
    if (e.cancelable) e.preventDefault();
  }
}

function applyFixedBodyLock(): void {
  if (ownedFixedLock) return;
  // Respect modals that already applied their own inline `position: fixed` lock
  if (document.body.style.position === 'fixed') return;

  savedScrollY = window.scrollY || document.documentElement.scrollTop || 0;
  const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;

  savedStyles = {
    htmlOverflow: document.documentElement.style.overflow,
    htmlOverscrollBehavior: document.documentElement.style.overscrollBehavior,
    bodyOverflow: document.body.style.overflow,
    bodyOverscrollBehavior: document.body.style.overscrollBehavior,
    bodyPosition: document.body.style.position,
    bodyTop: document.body.style.top,
    bodyLeft: document.body.style.left,
    bodyRight: document.body.style.right,
    bodyWidth: document.body.style.width,
    bodyPaddingRight: document.body.style.paddingRight,
  };

  document.documentElement.style.overflow = 'hidden';
  document.documentElement.style.overscrollBehavior = 'none';
  document.body.style.overflow = 'hidden';
  document.body.style.overscrollBehavior = 'none';
  document.body.style.position = 'fixed';
  document.body.style.top = `-${savedScrollY}px`;
  document.body.style.left = '0';
  document.body.style.right = '0';
  document.body.style.width = '100%';
  if (scrollbarWidth > 0) {
    document.body.style.paddingRight = `${scrollbarWidth}px`;
  }

  ownedFixedLock = true;
}

function releaseFixedBodyLock(): void {
  if (!ownedFixedLock || !savedStyles) return;

  document.documentElement.style.overflow = savedStyles.htmlOverflow;
  document.documentElement.style.overscrollBehavior = savedStyles.htmlOverscrollBehavior;
  document.body.style.overflow = savedStyles.bodyOverflow;
  document.body.style.overscrollBehavior = savedStyles.bodyOverscrollBehavior;
  document.body.style.position = savedStyles.bodyPosition;
  document.body.style.top = savedStyles.bodyTop;
  document.body.style.left = savedStyles.bodyLeft;
  document.body.style.right = savedStyles.bodyRight;
  document.body.style.width = savedStyles.bodyWidth;
  document.body.style.paddingRight = savedStyles.bodyPaddingRight;

  const restoreY = savedScrollY;
  ownedFixedLock = false;
  savedStyles = null;
  window.scrollTo(0, restoreY);
}

function syncLockState(): void {
  const overlays = getVisibleModalOverlays();
  const shouldLock = overlays.length > 0;

  if (shouldLock) {
    if (!isLocked) {
      document.documentElement.classList.add('modal-scroll-locked');
      document.body.classList.add('modal-scroll-locked');
      document.addEventListener('wheel', handleWheel, { passive: false, capture: true });
      document.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true });
      document.addEventListener('touchmove', handleTouchMove, { passive: false, capture: true });
      isLocked = true;
    }
    applyFixedBodyLock();
  } else if (isLocked) {
    document.documentElement.classList.remove('modal-scroll-locked');
    document.body.classList.remove('modal-scroll-locked');
    document.removeEventListener('wheel', handleWheel, true);
    document.removeEventListener('touchstart', handleTouchStart, true);
    document.removeEventListener('touchmove', handleTouchMove, true);
    isLocked = false;
    releaseFixedBodyLock();
  }
}

function scheduleSync(): void {
  if (rafId !== null) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = null;
    syncLockState();
  });
}

export function installGlobalModalScrollLock(): void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return;
  installed = true;

  const startObserver = () => {
    const observer = new MutationObserver(scheduleSync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'aria-hidden'],
    });
    syncLockState();
  };

  if (document.body) {
    startObserver();
  } else {
    document.addEventListener('DOMContentLoaded', startObserver, { once: true });
  }
}
