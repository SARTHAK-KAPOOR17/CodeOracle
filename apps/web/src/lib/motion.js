/** Motion helpers. Everything here is a no-op when the user prefers reduced motion. */
import { useEffect, useRef, useState } from 'react';

export function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Inline style that delays an entrance animation for item `i` of a list. */
export function stagger(i, step = 70, base = 0) {
  return { animationDelay: `${base + i * step}ms` };
}

/**
 * Counts a number up from 0 when it first appears (or from its last value when it changes).
 * Non-numbers are returned unchanged. Without matchMedia (tests, old browsers) or with reduced
 * motion the final value is shown at once.
 */
export function useCountUp(value, duration = 900) {
  const animate = typeof value === 'number' && Number.isFinite(value) && !prefersReducedMotion();
  const [shown, setShown] = useState(animate ? 0 : value);
  const from = useRef(0);

  useEffect(() => {
    if (!animate) {
      setShown(value);
      return undefined;
    }
    const start = performance.now();
    const begin = from.current;
    let frame;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 4;
      setShown(Math.round(begin + (value - begin) * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
      else from.current = value;
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, animate, duration]);

  return animate ? shown : value;
}
