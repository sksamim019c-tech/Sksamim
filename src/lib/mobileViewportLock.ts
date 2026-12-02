/**
 * Locks the web runtime to behave like a native Android viewport:
 * disables browser pinch-to-zoom, Ctrl+wheel zoom, and double-tap zoom
 * while preserving smooth scrolling in scrollable panels and 3D OrbitControls.
 */
export function installNativeAppViewportGuard(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => undefined;
  }

  let lastTouchEnd = 0;

  const preventGesture = (event: Event) => {
    event.preventDefault();
  };

  const onTouchStart = (event: TouchEvent) => {
    if (event.touches.length <= 1) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-allow-3d-touch="true"]')) return;
    event.preventDefault();
  };

  const onTouchMove = (event: TouchEvent) => {
    if (event.touches.length <= 1) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('[data-allow-3d-touch="true"]')) return;
    event.preventDefault();
  };

  const onTouchEnd = (event: TouchEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    const now = performance.now();
    if (now - lastTouchEnd <= 280) {
      event.preventDefault();
    }
    lastTouchEnd = now;
  };

  const onWheel = (event: WheelEvent) => {
    if (event.ctrlKey) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-allow-3d-touch="true"]')) return;
      event.preventDefault();
    }
  };

  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('gestureend', preventGesture, { passive: false });
  document.addEventListener('touchstart', onTouchStart, { passive: false });
  document.addEventListener('touchmove', onTouchMove, { passive: false });
  document.addEventListener('touchend', onTouchEnd, { passive: false });
  window.addEventListener('wheel', onWheel, { passive: false });

  return () => {
    document.removeEventListener('gesturestart', preventGesture);
    document.removeEventListener('gesturechange', preventGesture);
    document.removeEventListener('gestureend', preventGesture);
    document.removeEventListener('touchstart', onTouchStart);
    document.removeEventListener('touchmove', onTouchMove);
    document.removeEventListener('touchend', onTouchEnd);
    window.removeEventListener('wheel', onWheel);
  };
}
