import { useCallback, useEffect, useSyncExternalStore } from 'react';

/** Theme preference: 'light' (default), 'dark' or 'system'. Stored only in this browser. */
export const THEMES = ['light', 'dark', 'system'];
const KEY = 'faultline.theme';
const listeners = new Set();
const media = () =>
  typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-color-scheme: dark)')
    : null;

export function getThemePreference() {
  try {
    const value = window.localStorage.getItem(KEY);
    return THEMES.includes(value) ? value : 'light';
  } catch {
    return 'light';
  }
}

export function resolveTheme(pref) {
  if (pref === 'system') return media()?.matches ? 'dark' : 'light';
  return pref;
}

function apply(pref) {
  const dark = resolveTheme(pref) === 'dark';
  document.documentElement.classList.toggle('dark', dark);
}

export function setThemePreference(pref) {
  if (!THEMES.includes(pref)) return;
  try {
    window.localStorage.setItem(KEY, pref);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  apply(pref);
  listeners.forEach((l) => l());
}

function subscribe(listener) {
  listeners.add(listener);
  const mq = media();
  const onSystem = () => {
    if (getThemePreference() === 'system') apply('system');
    listener();
  };
  mq?.addEventListener?.('change', onSystem);
  return () => {
    listeners.delete(listener);
    mq?.removeEventListener?.('change', onSystem);
  };
}

/** [preference, resolved ('light' | 'dark'), setPreference] */
export function useTheme() {
  const pref = useSyncExternalStore(subscribe, getThemePreference, () => 'light');
  const resolved = useSyncExternalStore(
    subscribe,
    () => resolveTheme(getThemePreference()),
    () => 'light',
  );
  useEffect(() => apply(pref), [pref]);
  const set = useCallback((p) => setThemePreference(p), []);
  return [pref, resolved, set];
}
