import { COMPANY } from '../../legal/company.js';
import LegalLayout, { A, H2, P, Table } from './LegalLayout.jsx';

export default function Subprocessors() {
  return (
    <LegalLayout
      title="Sub-processors"
      summary={
        <p className="mt-2">
          The companies that process data for Faultline, what they do, and where. We use no
          advertising, analytics or tracking providers.
        </p>
      }
    >
      <Table
        head={['Provider', 'What it does', 'Data', 'Location']}
        rows={[
          [
            'GitHub, Inc.',
            'Sign-in, the GitHub App, repository access, posting comments and fix pull requests',
            'Account ids, repository and pull-request data',
            'United States',
          ],
          ['MongoDB, Inc. (Atlas)', 'Database', 'All stored data', COMPANY.databaseRegion],
          [
            'Google LLC (Gemini API, paid tier)',
            'AI review, fix drafts and code embeddings. Only when AI features are turned on',
            'Changed code and related snippets',
            'United States / global',
          ],
          [
            'Cloudflare, Inc.',
            'Hosting the web app, secure tunnel to the API, TLS',
            'Network traffic, IP addresses',
            'Global',
          ],
          [
            COMPANY.hosting,
            'Servers running the API, worker and analyzer',
            'All processed data',
            COMPANY.hostingRegion,
          ],
        ]}
      />
      <H2 id="not">Run on our own servers (not sub-processors)</H2>
      <P>
        Redis (job queue), Prometheus and Grafana (monitoring), and the analysis tools Gitleaks,
        ESLint and Semgrep. They run inside our infrastructure. Semgrep&apos;s usage reporting is
        turned off, so no code or metadata is sent to Semgrep.
      </P>
      <H2 id="changes">Changes</H2>
      <P>
        We update this list before a new sub-processor starts processing personal data. To be told
        about changes, or to object to one, email{' '}
        <A href={`mailto:${COMPANY.email}`}>{COMPANY.email}</A>.
      </P>
    </LegalLayout>
  );
}
