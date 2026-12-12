import { Cookie } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

const KEY = 'faultline.cookieNotice';
const VERSION = '1';

function seen() {
  try {
    return window.localStorage.getItem(KEY) === VERSION;
  } catch {
    return false;
  }
}

/**
 * Cookie notice. Faultline sets only strictly necessary cookies (sign-in) and loads no
 * analytics, ads or trackers, so there is nothing to opt in to and no consent is collected.
 * If optional cookies or trackers are ever added, they must stay off until the user opts in
 * here (docs/LEGAL.md), with "Reject" as prominent as "Accept".
 */
export default function CookieNotice() {
  const [hidden, setHidden] = useState(seen);
  if (hidden) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(KEY, VERSION);
    } catch {
      // Private mode: shown again next visit.
    }
    setHidden(true);
  };

  return (
    <section
      aria-label="Cookie notice"
      className="fixed inset-x-3 bottom-3 z-50 animate-slide-up [animation-delay:600ms] mx-auto max-w-xl rounded-2xl border border-zinc-200 bg-white/95 p-4 shadow-xl shadow-zinc-900/10 backdrop-blur sm:inset-x-auto sm:right-4 sm:bottom-4 dark:border-zinc-800 dark:bg-zinc-900/95 dark:shadow-black/40"
    >
      <div className="flex gap-3">
        <Cookie
          className="mt-0.5 h-5 w-5 shrink-0 text-orange-600 dark:text-orange-400"
          aria-hidden="true"
        />
        <div className="text-sm">
          <p className="font-medium text-zinc-900 dark:text-zinc-100">Only essential cookies</p>
          <p className="mt-1 text-zinc-600 dark:text-zinc-400">
            Faultline uses cookies only to keep you signed in. No analytics, advertising or
            tracking. Your theme choice is saved in this browser.{' '}
            <Link
              to="/legal/cookies"
              className="font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300"
            >
              Cookie Policy
            </Link>
          </p>
          <div className="mt-3">
            <button
              type="button"
              onClick={dismiss}
              className="press rounded-lg bg-zinc-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
