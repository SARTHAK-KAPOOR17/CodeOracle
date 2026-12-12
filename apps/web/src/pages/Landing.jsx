import {
  ArrowRight,
  Bot,
  Gauge,
  GitPullRequest,
  KeyRound,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import { useMe } from '../hooks/useAuth.js';

const STEPS = [
  {
    icon: GitPullRequest,
    title: 'Install on your repos',
    text: 'Add the GitHub App and pick the repositories to watch. No code changes needed.',
  },
  {
    icon: Bot,
    title: 'Open a pull request',
    text: 'Secrets scan, static analysis and an AI review run on exactly the lines you changed.',
  },
  {
    icon: ShieldCheck,
    title: 'Merge with confidence',
    text: 'Inline comments, a risk score and test-verified fixes land before the code does.',
  },
];

const FEATURES = [
  {
    icon: KeyRound,
    title: 'Leaked secrets',
    text: 'Gitleaks + Semgrep catch keys before they ship.',
  },
  {
    icon: Bot,
    title: 'AI review',
    text: 'An LLM reviewer that reports real bugs, not style nits.',
  },
  { icon: Gauge, title: 'Bug Risk Score', text: 'Hotspots, churn and test gaps in one number.' },
  { icon: Wrench, title: 'Verified fixes', text: 'Fixes are opened only when your tests pass.' },
];

export default function Landing() {
  const [params] = useSearchParams();
  const { data: user } = useMe();
  const loginFailed = params.get('login') === 'failed';
  const primary =
    'inline-flex items-center justify-center gap-2 rounded-lg bg-orange-500 px-5 py-2.5 font-medium text-zinc-950 hover:bg-orange-400';
  const secondary =
    'inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 px-5 py-2.5 font-medium text-zinc-200 hover:bg-zinc-900';

  return (
    <div className="min-h-screen">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-4 py-5 sm:px-6">
        <Logo />
        {user ? (
          <Link to="/dashboard" className="text-sm text-zinc-300 hover:text-white">
            Dashboard
          </Link>
        ) : (
          <div className="flex items-center gap-4 text-sm">
            <Link to="/login" className="text-zinc-300 hover:text-white">
              Sign in
            </Link>
            <Link
              to="/login?mode=signup"
              className="rounded-lg bg-orange-500 px-3 py-1.5 font-medium text-zinc-950 hover:bg-orange-400"
            >
              Create account
            </Link>
          </div>
        )}
      </header>

      <main>
        <section className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-80 max-w-3xl rounded-full bg-orange-500/10 blur-3xl"
          />
          <div className="relative mx-auto max-w-3xl px-4 pb-16 pt-14 text-center sm:pt-24">
            <p className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/70 px-3 py-1 text-xs text-zinc-400">
              Pre-merge review for GitHub pull requests
            </p>
            <h1 className="text-4xl font-bold tracking-tight sm:text-6xl">
              Find the faultlines
              <br className="hidden sm:block" /> before they break.
            </h1>
            <p className="mx-auto mt-5 max-w-xl text-lg text-zinc-400">
              Faultline reviews every pull request for leaked secrets, bugs and risky changes — and
              proposes fixes that are verified by your own tests.
            </p>
            {loginFailed && (
              <p
                role="alert"
                className="mx-auto mt-6 max-w-sm rounded-md bg-red-950 px-4 py-2 text-sm text-red-300"
              >
                GitHub login failed. Please try again.
              </p>
            )}
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              {user ? (
                <Link to="/repos" className={primary}>
                  Install on GitHub <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <Link to="/login?mode=signup" className={primary}>
                  Get started <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
              <Link to="/demo" className={secondary}>
                View demo
              </Link>
            </div>
          </div>
        </section>

        <section aria-labelledby="how" className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 id="how" className="text-center text-2xl font-semibold tracking-tight">
            How it works
          </h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {STEPS.map(({ icon: Icon, title, text }, i) => (
              <li key={title} className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-6">
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-500/15 text-sm font-semibold text-orange-300">
                    {i + 1}
                  </span>
                  <Icon className="h-5 w-5 text-zinc-400" aria-hidden="true" />
                </div>
                <h3 className="mt-4 font-semibold">{title}</h3>
                <p className="mt-2 text-sm text-zinc-400">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-label="Features" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <div key={title} className="rounded-xl border border-zinc-800 p-5">
                <Icon className="h-5 w-5 text-orange-400" aria-hidden="true" />
                <h3 className="mt-3 font-medium">{title}</h3>
                <p className="mt-1 text-sm text-zinc-400">{text}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-zinc-900 py-6 text-center text-xs text-zinc-600">
        Faultline · Find the faultlines before they break.
      </footer>
    </div>
  );
}
