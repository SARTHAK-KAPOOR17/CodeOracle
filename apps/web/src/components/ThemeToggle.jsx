import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../lib/theme.js';

const OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

/** Light / Dark / System switch: a radio group, so arrow keys move between options. */
export default function ThemeToggle({ className = '' }) {
  const [pref, , setPref] = useTheme();

  const onKeyDown = (e) => {
    const i = OPTIONS.findIndex((o) => o.value === pref);
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = OPTIONS[(i + step + OPTIONS.length) % OPTIONS.length];
    setPref(next.value);
    e.currentTarget.querySelector(`[data-value="${next.value}"]`)?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      onKeyDown={onKeyDown}
      className={`inline-flex items-center gap-0.5 rounded-full border border-zinc-200 bg-zinc-100/80 p-0.5 dark:border-zinc-800 dark:bg-zinc-900 ${className}`}
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = pref === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={label}
            title={`${label} theme`}
            data-value={value}
            tabIndex={active ? 0 : -1}
            onClick={() => setPref(value)}
            className={`press flex h-7 w-7 items-center justify-center rounded-full transition ${
              active
                ? 'bg-white text-zinc-900 shadow-sm ring-1 ring-zinc-200 dark:bg-zinc-700 dark:text-white dark:ring-zinc-600'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
            }`}
          >
            <Icon
              className={`h-3.5 w-3.5 transition-transform duration-500 ${active ? 'rotate-[360deg]' : ''}`}
              aria-hidden="true"
            />
          </button>
        );
      })}
    </div>
  );
}
