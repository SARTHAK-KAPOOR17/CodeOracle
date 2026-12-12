import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../lib/motion.js';
import Logo from './Logo.jsx';

const KEY = 'faultline.intro';
const SCALE = 3.2; // size of the logo in the middle of the screen, relative to the header logo
const HOLD_MS = 1650; // time the big logo stays centered before it flies into place
const FLY_MS = 800;

/** Play once per browser session, never with reduced motion or without matchMedia (tests). */
function shouldPlay() {
  if (prefersReducedMotion()) return false;
  try {
    return window.sessionStorage.getItem(KEY) !== '1';
  } catch {
    return false;
  }
}

/**
 * Entrance animation: the Faultline logo assembles in the middle of the screen, then flies to
 * the logo in the page header and the page appears. Decorative only (aria-hidden), never traps
 * focus, and any click or key skips it.
 */
export default function LogoIntro() {
  const [playing, setPlaying] = useState(shouldPlay);
  const overlay = useRef(null);
  const box = useRef(null);

  // Center the big logo before the first paint so it never jumps.
  useLayoutEffect(() => {
    if (!playing || !box.current) return;
    const { offsetWidth: w, offsetHeight: h } = box.current;
    const x = (window.innerWidth - w * SCALE) / 2;
    const y = (window.innerHeight - h * SCALE) / 2;
    box.current.style.transform = `translate(${x}px, ${y}px) scale(${SCALE})`;
  }, [playing]);

  useEffect(() => {
    if (!playing) return undefined;
    const root = document.documentElement;
    root.classList.add('logo-intro');
    try {
      window.sessionStorage.setItem(KEY, '1');
    } catch {
      // Private mode: the intro may play again next visit.
    }

    let done = false;
    const running = [];
    const finish = () => {
      if (done) return;
      done = true;
      root.classList.remove('logo-intro');
      setPlaying(false);
    };

    const fly = () => {
      if (done || !box.current || !overlay.current) return;
      const target = [...document.querySelectorAll('[data-logo-anchor]')].find(
        (el) => el.getBoundingClientRect().width > 0,
      );
      const fade = overlay.current.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: FLY_MS * 0.7,
        delay: target ? FLY_MS * 0.3 : 0,
        easing: 'ease-out',
        fill: 'forwards',
      });
      running.push(fade);
      if (!target) {
        fade.finished.then(finish, finish);
        return;
      }
      const to = target.getBoundingClientRect();
      const move = box.current.animate(
        [
          { transform: box.current.style.transform },
          { transform: `translate(${to.left}px, ${to.top}px) scale(1)` },
        ],
        { duration: FLY_MS, easing: 'cubic-bezier(0.7, 0, 0.2, 1)', fill: 'forwards' },
      );
      running.push(move);
      move.finished.then(finish, finish);
    };

    const timer = window.setTimeout(fly, HOLD_MS);
    const skip = () => {
      window.clearTimeout(timer);
      running.forEach((a) => a.cancel());
      finish();
    };
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
      running.forEach((a) => a.cancel());
      root.classList.remove('logo-intro');
    };
  }, [playing]);

  if (!playing) return null;
  return (
    <div aria-hidden="true" data-testid="logo-intro" className="fixed inset-0 z-[90]">
      <div ref={overlay} className="absolute inset-0 bg-white dark:bg-zinc-950">
        <div className="logo-intro-glow absolute left-1/2 top-1/2 h-72 w-72 rounded-full bg-orange-400/25 blur-3xl dark:bg-orange-500/15" />
      </div>
      <div
        ref={box}
        className="absolute left-0 top-0 origin-top-left text-zinc-900 dark:text-zinc-50"
      >
        <Logo intro anchor={false} />
      </div>
    </div>
  );
}
