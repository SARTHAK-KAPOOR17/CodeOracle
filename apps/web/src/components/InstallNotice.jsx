import { useSearchParams } from 'react-router-dom';

const MESSAGES = {
  success: { tone: 'ok', text: 'GitHub App installed. Your repositories are listed below.' },
  pending: {
    tone: 'info',
    text: 'Installation received. Repositories will appear once GitHub confirms it.',
  },
  requested: {
    tone: 'info',
    text: 'Installation requested. An organization owner must approve it.',
  },
  failed: { tone: 'error', text: 'Could not complete the installation. Please try again.' },
};

const TONES = {
  ok: 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200',
  info: 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200',
  error:
    'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200',
};

/** Shows the result of the GitHub App install redirect (?install=...). */
export default function InstallNotice() {
  const [params] = useSearchParams();
  const notice = MESSAGES[params.get('install')];
  if (!notice) return null;
  return (
    <p role="status" className={`mb-6 rounded-lg border px-4 py-3 text-sm ${TONES[notice.tone]}`}>
      {notice.text}
    </p>
  );
}
