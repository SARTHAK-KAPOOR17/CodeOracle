import { Download, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FormError, inputClass } from './auth/AuthLayout.jsx';
import CodeInput from './auth/CodeInput.jsx';
import Card, { CardHeader } from './ui/Card.jsx';
import { API_URL, apiFetch } from '../lib/api.js';
import { formatDate } from '../lib/format.js';

/** Data access (JSON download) and account deletion (2FA code + typing DELETE). */
export default function DataRightsCard({ user }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(null);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const download = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const res = await fetch(`${API_URL}/api/account/export`, { credentials: 'include' });
      if (!res.ok) throw new Error('The download did not work. Please try again.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'faultline-data.json';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(err.message);
    } finally {
      setDownloading(false);
    }
  };

  const remove = async (e) => {
    e.preventDefault();
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch('/api/account/delete', { method: 'POST', body: { code, confirm } });
      queryClient.clear();
      navigate('/?deleted=1', { replace: true });
    } catch (err) {
      setDeleteError(err.details?.[0]?.message ?? err.message);
      setDeleting(false);
    }
  };

  return (
    <Card className="lg:col-span-2" id="your-data">
      <CardHeader title="Your data" />
      <div className="grid gap-6 p-5 text-sm text-zinc-600 md:grid-cols-2 dark:text-zinc-400">
        <div>
          <h3 className="font-medium text-zinc-900 dark:text-zinc-100">Download my data</h3>
          <p className="mt-1">
            A JSON file with your account, installations, repositories, analyses, findings and
            fixes. Analyses are kept for 180 days.{' '}
            <Link to="/legal/privacy#retention" className="underline underline-offset-2">
              Retention
            </Link>
          </p>
          <button
            type="button"
            onClick={download}
            disabled={downloading}
            className="mt-3 inline-flex items-center gap-2 rounded-lg border border-zinc-300 px-3 py-2 font-medium text-zinc-800 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {downloading ? 'Preparing…' : 'Download my data'}
          </button>
          {downloadError && (
            <p role="alert" className="mt-2 text-red-700 dark:text-red-300">
              {downloadError}
            </p>
          )}
          {user?.terms?.acceptedAt && (
            <p className="mt-4 text-xs text-zinc-500 dark:text-zinc-400">
              You accepted the Terms and Privacy Policy (version {user.terms.version}) on{' '}
              {formatDate(user.terms.acceptedAt)}.
            </p>
          )}
        </div>

        <div>
          <h3 className="font-medium text-zinc-900 dark:text-zinc-100">Delete account</h3>
          <p className="mt-1">
            Deletes your account and all data for your installations, and uninstalls the Faultline
            App from your GitHub accounts. This cannot be undone.
          </p>
          {!open ? (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="mt-3 inline-flex items-center gap-2 rounded-lg border border-red-300 px-3 py-2 font-medium text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete account…
            </button>
          ) : (
            <form
              onSubmit={remove}
              className="mt-3 space-y-3 rounded-lg border border-red-200 p-3 dark:border-red-900/60"
            >
              <div>
                <label
                  htmlFor="delete-code"
                  className="mb-1.5 block text-zinc-700 dark:text-zinc-300"
                >
                  Code from your authenticator app
                </label>
                <CodeInput id="delete-code" value={code} onChange={setCode} autoFocus />
              </div>
              <div>
                <label
                  htmlFor="delete-confirm"
                  className="mb-1.5 block text-zinc-700 dark:text-zinc-300"
                >
                  Type <strong>DELETE</strong> to confirm
                </label>
                <input
                  id="delete-confirm"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="off"
                  className={inputClass}
                />
              </div>
              <FormError error={deleteError} />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={deleting || code.length !== 6 || confirm !== 'DELETE'}
                  className="rounded-lg bg-red-600 px-3 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {deleting ? 'Deleting…' : 'Delete my account'}
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-3 py-2 text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </Card>
  );
}
