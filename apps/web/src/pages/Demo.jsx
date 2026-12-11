import { ArrowLeft, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import Logo from '../components/Logo.jsx';
import { loginUrl } from '../lib/api.js';

/** Placeholder until demo mode (F4.6: seeded sample repo, no login) is built. */
export default function Demo() {
  return (
    <div className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center gap-5 px-4 text-center">
      <Logo />
      <Sparkles className="h-8 w-8 text-orange-400" aria-hidden="true" />
      <h1 className="text-2xl font-semibold">The live demo is on its way</h1>
      <p className="text-zinc-400">
        A read-only demo with a sample repository is coming soon. Until then, sign in with GitHub
        and install the app on a test repository to see Faultline review a real pull request.
      </p>
      <div className="flex flex-wrap justify-center gap-3">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 px-4 py-2 text-sm hover:bg-zinc-900"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back
        </Link>
        <a
          href={loginUrl}
          className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-zinc-950 hover:bg-orange-400"
        >
          Sign in with GitHub
        </a>
      </div>
    </div>
  );
}
