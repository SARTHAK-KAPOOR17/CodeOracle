import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import AuthLayout, {
  FormError,
  inputClass,
  primaryButton,
  secondaryButton,
} from '../components/auth/AuthLayout.jsx';
import GitHubIcon from '../components/auth/GitHubIcon.jsx';
import Spinner from '../components/Spinner.jsx';
import { authRedirect, useAuthAction, useMe } from '../hooks/useAuth.js';
import { loginUrl } from '../lib/api.js';

const MESSAGES = {
  failed: 'GitHub sign-in did not complete. Please try again.',
  required: 'Please sign in to continue.',
};

function errorText(err) {
  if (!err) return null;
  const detail = err.details?.[0]?.message;
  return detail ?? err.message ?? 'Something went wrong. Please try again.';
}

/** Sign in or create an account: GitHub, or email + password. 2FA always follows. */
export default function Login() {
  const [params, setParams] = useSearchParams();
  const mode = params.get('mode') === 'signup' ? 'signup' : 'signin';
  const navigate = useNavigate();
  const { data: user, isLoading } = useMe();
  const signin = useAuthAction('/api/auth/login');
  const signup = useAuthAction('/api/auth/signup');
  const action = mode === 'signup' ? signup : signin;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  if (isLoading) return <Spinner label="Loading…" />;
  // Already (half) signed in: continue where they belong.
  if (user && !action.isPending && !action.isSuccess) {
    return <Navigate to={authRedirect(user) ?? '/dashboard'} replace />;
  }

  const switchMode = (next) => {
    signin.reset();
    signup.reset();
    setParams(next === 'signup' ? { mode: 'signup' } : {}, { replace: true });
  };

  const submit = (e) => {
    e.preventDefault();
    action.mutate(
      { email: email.trim(), password },
      {
        onSuccess: (res) =>
          navigate(res?.next === 'verify' ? '/login/2fa' : '/setup-2fa', { replace: true }),
      },
    );
  };

  const notice = MESSAGES[params.get('login')];
  const isSignup = mode === 'signup';

  return (
    <AuthLayout
      title={isSignup ? 'Create your Faultline account' : 'Sign in to Faultline'}
      subtitle={
        isSignup
          ? 'Two-factor authentication is set up right after, for every account.'
          : 'Welcome back. You will be asked for your authenticator code next.'
      }
      footer={
        isSignup ? (
          <>
            Already have an account?{' '}
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className="text-orange-300 hover:text-orange-200"
            >
              Sign in
            </button>
          </>
        ) : (
          <>
            New to Faultline?{' '}
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className="text-orange-300 hover:text-orange-200"
            >
              Create an account
            </button>
          </>
        )
      }
    >
      <div
        role="tablist"
        aria-label="Account"
        className="mb-6 grid grid-cols-2 rounded-lg bg-zinc-950 p-1 text-sm"
      >
        {[
          ['signin', 'Sign in'],
          ['signup', 'Create account'],
        ].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={mode === key}
            onClick={() => switchMode(key)}
            className={`rounded-md px-3 py-2 font-medium transition-colors ${
              mode === key ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {notice && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-200"
        >
          {notice}
        </p>
      )}

      <a href={loginUrl} className={secondaryButton}>
        <GitHubIcon />
        {isSignup ? 'Sign up with GitHub' : 'Continue with GitHub'}
      </a>

      <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wide text-zinc-500">
        <span className="h-px flex-1 bg-zinc-800" /> or with email{' '}
        <span className="h-px flex-1 bg-zinc-800" />
      </div>

      <form onSubmit={submit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm text-zinc-300">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputClass}
            placeholder="you@company.com"
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="password" className="text-sm text-zinc-300">
              Password
            </label>
            {isSignup && <span className="text-xs text-zinc-500">12+ characters</span>}
          </div>
          <div className="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              required
              minLength={isSignup ? 12 : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${inputClass} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-zinc-500 hover:text-zinc-300"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        <FormError error={errorText(action.error)} />
        <button
          type="submit"
          disabled={action.isPending || !email || !password}
          className={primaryButton}
        >
          {action.isPending ? 'Please wait…' : isSignup ? 'Create account' : 'Sign in'}
        </button>
      </form>

      <p className="mt-5 text-center text-xs text-zinc-500">
        By continuing you agree to Faultline analyzing only the repositories you install it on.{' '}
        <Link to="/" className="text-zinc-400 hover:text-zinc-200">
          Learn more
        </Link>
      </p>
    </AuthLayout>
  );
}
