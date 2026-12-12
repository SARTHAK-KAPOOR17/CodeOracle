import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LogoIntro from './components/LogoIntro.jsx';
import Reveal from './components/Reveal.jsx';
import { prefersReducedMotion, stagger, useCountUp } from './lib/motion.js';

function mockMatchMedia(reduce) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((q) => ({ matches: reduce && q.includes('reduce'), media: q })),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('motion helpers', () => {
  it('staggers delays per item', () => {
    expect(stagger(0)).toEqual({ animationDelay: '0ms' });
    expect(stagger(3, 50, 100)).toEqual({ animationDelay: '250ms' });
  });

  it('treats a missing matchMedia as reduced motion', () => {
    expect(prefersReducedMotion()).toBe(true);
  });

  it('shows the final value at once with reduced motion', () => {
    mockMatchMedia(true);
    const { result } = renderHook(() => useCountUp(42));
    expect(result.current).toBe(42);
  });

  it('passes non-numbers through unchanged', () => {
    mockMatchMedia(false);
    const { result } = renderHook(() => useCountUp('< $0.01'));
    expect(result.current).toBe('< $0.01');
  });

  it('counts up to the value when motion is allowed', async () => {
    mockMatchMedia(false);
    let now = 0;
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const { result } = renderHook(() => useCountUp(80, 100));
    expect(result.current).toBe(0);
    await act(async () => {
      now = 50;
      frames.shift()(now);
    });
    expect(result.current).toBeGreaterThan(0);
    expect(result.current).toBeLessThan(80);
    await act(async () => {
      now = 100;
      frames.shift()(now);
    });
    expect(result.current).toBe(80);
  });
});

describe('Reveal', () => {
  it('shows content immediately without IntersectionObserver', () => {
    render(<Reveal as="section">Hello</Reveal>);
    expect(screen.getByText('Hello').className).toContain('is-visible');
  });

  it('reveals content when it scrolls into view', () => {
    let trigger;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      'IntersectionObserver',
      vi.fn(function Observer(cb) {
        trigger = cb;
        this.observe = observe;
        this.disconnect = disconnect;
      }),
    );
    render(<Reveal delay={120}>Later</Reveal>);
    const el = screen.getByText('Later');
    expect(el.className).not.toContain('is-visible');
    expect(el.style.getPropertyValue('--reveal-delay')).toBe('120ms');
    act(() => trigger([{ isIntersecting: true }]));
    expect(el.className).toContain('is-visible');
    expect(disconnect).toHaveBeenCalled();
  });
});

describe('LogoIntro', () => {
  afterEach(() => window.sessionStorage.clear());

  it('does not play with reduced motion or without matchMedia', () => {
    render(<LogoIntro />);
    expect(screen.queryByTestId('logo-intro')).toBeNull();
    mockMatchMedia(true);
    render(<LogoIntro />);
    expect(screen.queryByTestId('logo-intro')).toBeNull();
  });

  it('plays once per session, hides the header logo, and any key skips it', () => {
    mockMatchMedia(false);
    render(<LogoIntro />);
    const intro = screen.getByTestId('logo-intro');
    expect(intro.getAttribute('aria-hidden')).toBe('true');
    expect(document.documentElement.classList.contains('logo-intro')).toBe(true);
    expect(window.sessionStorage.getItem('faultline.intro')).toBe('1');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('logo-intro')).toBeNull();
    expect(document.documentElement.classList.contains('logo-intro')).toBe(false);
    cleanup();
    render(<LogoIntro />);
    expect(screen.queryByTestId('logo-intro')).toBeNull();
  });
});
