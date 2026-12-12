import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Gauge,
  GitPullRequest,
  KeyRound,
  Lock,
  ScanSearch,
  ShieldCheck,
  Trash2,
  Wrench,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import PublicHeader from '../components/layout/PublicHeader.jsx';
import SiteFooter from '../components/layout/SiteFooter.jsx';
import Reveal from '../components/Reveal.jsx';
import { useMe } from '../hooks/useAuth.js';
import { stagger } from '../lib/motion.js';

const STEPS = [
  {
    icon: GitPullRequest,
    title: 'Install on your repos',
    text: 'Add the GitHub App and pick the repositories to watch. No code changes needed.',
  },
  {
    icon: ScanSearch,
    title: 'Open a pull request',
    text: 'A secrets scan, static analysis and an optional AI review run on the lines you changed.',
  },
  {
    icon: ShieldCheck,
    title: 'Review before you merge',
    text: 'Inline comments, a risk score and test-checked fix suggestions arrive before the code lands.',
  },
];

const FEATURES = [
  {
    icon: KeyRound,
    title: 'Leaked secrets',
    text: 'Gitleaks scans every change for API keys, tokens and private keys.',
  },
  {
    icon: Bot,
    title: 'AI review',
    text: 'An AI reviewer that looks for bugs rather than style. Its findings are always labeled.',
  },
  {
    icon: Gauge,
    title: 'Bug Risk Score',
    text: 'File hotspots, churn and missing tests, combined into one number from 0 to 100.',
  },
  {
    icon: Wrench,
    title: 'Tested fixes',
    text: "A fix pull request is opened only after your repository's own tests pass in a sandbox.",
  },
];

const PRIVACY = [
  { icon: Lock, text: 'Your code is never used to train AI models.' },
  { icon: CheckCircle2, text: 'No analytics, trackers or ads. Only sign-in cookies.' },
  { icon: Trash2, text: 'Analyses are deleted after 180 days. Delete everything at any time.' },
];

/** Static illustration of a review comment. Labeled as an example: not a real customer PR. */
function ExampleComment() {
  return (
    <figure
      className="relative mx-auto mt-14 max-w-3xl animate-scale-in"
      style={stagger(0, 0, 450)}
    >
      <div
        aria-hidden="true"
        className="absolute -inset-4 animate-drift rounded-3xl bg-gradient-to-b from-orange-200/60 to-transparent blur-2xl dark:from-orange-500/10"
      />
      <div className="relative overflow-hidden rounded-2xl border border-zinc-200 bg-white text-left shadow-2xl shadow-zinc-900/10 dark:border-zinc-800 dark:bg-zinc-900 dark:shadow-black/40">
        <div className="flex items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5 dark:border-zinc-800 dark:bg-zinc-950/60">
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          <span className="h-2.5 w-2.5 rounded-full bg-zinc-300 dark:bg-zinc-700" />
          <span className="ml-3 font-mono text-xs text-zinc-500 dark:text-zinc-400">
            src/cart/total.js
          </span>
        </div>
        <pre className="overflow-x-auto px-4 py-3 font-mono text-[13px] leading-6 text-zinc-700 dark:text-zinc-300">
          <span aria-hidden="true" className="text-zinc-500 dark:text-zinc-400 select-none">
            41{' '}
          </span>
          {'for (let i = 0; i '}
          <span className="rounded bg-red-100 px-0.5 text-red-800 ring-red-400/60 motion-safe:animate-[highlight_2.4s_ease-in-out_1.2s_2] dark:bg-red-500/20 dark:text-red-200">
            {'<='}
          </span>
          {' items.length; i++) {'}
        </pre>
        <div
          className="mx-4 mb-4 animate-fade-up rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
          style={stagger(0, 0, 900)}
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 font-medium text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200">
              high
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 font-medium text-violet-800 dark:bg-violet-500/15 dark:text-violet-200">
              <Bot className="h-3 w-3" aria-hidden="true" /> AI-generated
            </span>
            <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-orange-50 px-2 py-0.5 font-medium text-orange-800 dark:bg-orange-500/10 dark:text-orange-200">
              <Gauge className="h-3 w-3" aria-hidden="true" /> Risk 64
            </span>
          </div>
          <p className="mt-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
            Off-by-one: the loop reads past the end of <code className="font-mono">items</code>
          </p>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Suggested fix opened as a pull request. The repository&apos;s tests pass.
          </p>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-zinc-500 dark:text-zinc-400">
        Example output on sample code
      </figcaption>
    </figure>
  );
}

export default function Landing() {
  const [params] = useSearchParams();
  const { data: user } = useMe();
  const loginFailed = params.get('login') === 'failed';
  const deleted = params.get('deleted') === '1';
  const primary =
    'group inline-flex items-center justify-center gap-2 rounded-xl bg-orange-500 px-5 py-3 font-medium text-zinc-950 shadow-lg shadow-orange-500/25 transition hover:-translate-y-px hover:bg-orange-400 hover:shadow-orange-500/40 active:translate-y-0 active:scale-[0.98]';
  const secondary =
    'inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-5 py-3 font-medium text-zinc-800 shadow-sm transition hover:-translate-y-px hover:bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800 active:translate-y-0 active:scale-[0.98]';

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="skip-link">
        Skip to main content
      </a>
      <PublicHeader />

      <main id="main" className="flex-1">
        <section className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="bg-grid pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_at_top,black,transparent_70%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-96 max-w-3xl animate-drift rounded-full bg-orange-300/30 blur-3xl dark:bg-orange-500/10"
          />
          <div className="relative mx-auto max-w-4xl px-4 pb-20 pt-16 text-center sm:pt-24">
            <p
              style={stagger(0)}
              className="mx-auto mb-6 inline-flex animate-fade-up items-center gap-2 rounded-full border border-zinc-200 bg-white/80 px-3 py-1 text-xs font-medium text-zinc-600 shadow-sm backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-400"
            >
              <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-full bg-orange-500 opacity-75 motion-safe:animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-orange-500" />
              </span>
              Pre-merge review for GitHub pull requests
            </p>
            <h1
              style={stagger(1)}
              className="animate-fade-up text-4xl font-bold tracking-tight text-zinc-900 sm:text-6xl dark:text-zinc-50"
            >
              Find the faultlines
              <br className="hidden sm:block" />{' '}
              <span className="animate-gradient-pan bg-gradient-to-r from-orange-600 via-amber-600 to-orange-600 bg-[length:200%_auto] bg-clip-text text-transparent dark:from-orange-400 dark:via-amber-300 dark:to-orange-400">
                before they break.
              </span>
            </h1>
            <p
              style={stagger(2)}
              className="mx-auto mt-6 max-w-2xl animate-fade-up text-lg leading-8 text-zinc-600 dark:text-zinc-400"
            >
              Faultline reviews every pull request for leaked secrets, likely bugs and risky
              changes, and suggests fixes that are checked against your own tests.
            </p>
            {loginFailed && (
              <p
                role="alert"
                className="mx-auto mt-6 max-w-sm rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950 dark:text-red-300"
              >
                GitHub login failed. Please try again.
              </p>
            )}
            {deleted && (
              <p
                role="status"
                className="mx-auto mt-6 max-w-md rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950 dark:text-emerald-200"
              >
                Your account and data have been deleted.
              </p>
            )}
            <div
              style={stagger(3)}
              className="mt-10 flex animate-fade-up flex-col justify-center gap-3 sm:flex-row"
            >
              {user ? (
                <Link to="/repos" className={primary}>
                  Install on GitHub{' '}
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              ) : (
                <Link to="/login?mode=signup" className={primary}>
                  Get started free{' '}
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              )}
              <Link to="/demo" className={secondary}>
                View the demo
              </Link>
            </div>
            <p
              style={stagger(4)}
              className="mt-4 animate-fade-in text-xs text-zinc-500 dark:text-zinc-400"
            >
              Free. No credit card, no subscription.
            </p>
            <ExampleComment />
          </div>
        </section>

        <section
          aria-labelledby="how"
          className="border-y border-zinc-200 bg-zinc-50/70 dark:border-zinc-900 dark:bg-zinc-950"
        >
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <Reveal
              as="p"
              className="text-center text-sm font-semibold text-orange-700 dark:text-orange-400"
            >
              How it works
            </Reveal>
            <Reveal
              as="h2"
              delay={60}
              id="how"
              className="mt-2 text-center text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50"
            >
              From pull request to reviewed in minutes
            </Reveal>
            <ol className="mt-12 grid gap-6 md:grid-cols-3">
              {STEPS.map(({ icon: Icon, title, text }, i) => (
                <Reveal
                  as="li"
                  key={title}
                  delay={i * 120}
                  className="lift rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900/50 dark:shadow-none"
                >
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-100 text-sm font-bold text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">
                      {i + 1}
                    </span>
                    <Icon className="h-5 w-5 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
                  </div>
                  <h3 className="mt-5 font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{text}</p>
                </Reveal>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="features" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <Reveal
            as="h2"
            id="features"
            className="text-center text-3xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50"
          >
            Everything a pull request needs before merge
          </Reveal>
          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text }, i) => (
              <Reveal
                key={title}
                delay={i * 90}
                className="lift group rounded-2xl border border-zinc-200 bg-white p-6 hover:border-orange-300 hover:shadow-lg hover:shadow-orange-500/5 dark:border-zinc-800 dark:bg-zinc-900/40 dark:hover:border-orange-500/40"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-zinc-100 text-orange-600 transition duration-300 group-hover:-rotate-6 group-hover:scale-110 group-hover:bg-orange-100 dark:bg-zinc-800 dark:text-orange-400 dark:group-hover:bg-orange-500/15">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <h3 className="mt-4 font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
                <p className="mt-1.5 text-sm leading-6 text-zinc-600 dark:text-zinc-400">{text}</p>
              </Reveal>
            ))}
          </div>
        </section>

        <section aria-labelledby="privacy" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <Reveal className="rounded-3xl border border-zinc-200 bg-gradient-to-br from-zinc-50 to-white p-8 sm:p-12 dark:border-zinc-800 dark:from-zinc-900 dark:to-zinc-950">
            <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
              <div>
                <h2
                  id="privacy"
                  className="text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50"
                >
                  Built to respect your code
                </h2>
                <p className="mt-3 text-zinc-600 dark:text-zinc-400">
                  Faultline sees only the repositories you choose, and keeps their data only as long
                  as needed.
                </p>
                <Link
                  to="/legal/privacy"
                  className="group mt-4 inline-flex items-center gap-1 text-sm font-medium text-orange-700 hover:text-orange-800 dark:text-orange-300 dark:hover:text-orange-200"
                >
                  Read the Privacy Policy{' '}
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </div>
              <ul className="space-y-3">
                {PRIVACY.map(({ icon: Icon, text }, i) => (
                  <Reveal
                    as="li"
                    key={text}
                    delay={150 + i * 100}
                    className="lift flex items-start gap-3 rounded-xl border border-zinc-200 bg-white p-4 text-sm text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300"
                  >
                    <Icon
                      className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                    {text}
                  </Reveal>
                ))}
              </ul>
            </div>
          </Reveal>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
