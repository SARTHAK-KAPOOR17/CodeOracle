import { Link, useSearchParams } from 'react-router-dom';
import GitHubLoginButton from '../components/GitHubLoginButton.jsx';
import { useMe } from '../hooks/useAuth.js';

export default function Landing() {
  const [params] = useSearchParams();
  const { data: user } = useMe();
  const loginFailed = params.get('login') === 'failed';

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center gap-6 px-4 text-center">
      <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Faultline</h1>
      <p className="text-lg text-zinc-400">Find the faultlines before they break.</p>
      {loginFailed && (
        <p role="alert" className="rounded-md bg-red-950 px-4 py-2 text-sm text-red-300">
          GitHub login failed. Please try again.
        </p>
      )}
      {user ? (
        <Link
          to="/dashboard"
          className="rounded-lg bg-orange-500 px-5 py-2.5 font-medium text-zinc-950 hover:bg-orange-400"
        >
          Go to dashboard
        </Link>
      ) : (
        <GitHubLoginButton />
      )}
    </main>
  );
}
