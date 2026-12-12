import { Link } from 'react-router-dom';
import { COMPANY, RETENTION } from '../../legal/company.js';
import LegalLayout, { A, H2, H3, P, Table, UL } from './LegalLayout.jsx';

const mail = `mailto:${COMPANY.email}`;

export default function Privacy() {
  return (
    <LegalLayout
      title="Privacy Policy"
      summary={
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            We collect what we need to review your pull requests, and nothing for advertising.
          </li>
          <li>No analytics, tracking pixels, third-party scripts or marketing email.</li>
          <li>
            Your code is never used to train AI models, by us or by our AI provider (paid API tier
            only).
          </li>
          <li>
            Analyses are deleted after {RETENTION.analysisDays} days. You can download or delete
            everything from Settings at any time.
          </li>
        </ul>
      }
    >
      <H2 id="who">1. Who we are</H2>
      <P>
        Faultline is run by {COMPANY.name}, {COMPANY.address} (&quot;we&quot;, &quot;us&quot;). We
        are the controller of the personal data described here. For anything about privacy, write to{' '}
        <A href={mail}>{COMPANY.email}</A>.
      </P>
      <P>
        When you install Faultline on repositories, we process the code and pull-request data in
        them on your behalf. For that data, you (or your organization) decide what is processed, and
        we act as your processor. A data processing agreement is available on request.
      </P>

      <H2 id="collect">2. What we collect</H2>
      <H3>Your account</H3>
      <UL>
        <li>
          <strong>Email sign-up:</strong> your email address and a password hash (scrypt). We never
          store the password itself.
        </li>
        <li>
          <strong>GitHub sign-in:</strong> your GitHub user id, username and avatar URL. We do not
          store your GitHub email address, and we do not keep your GitHub access token.
        </li>
        <li>
          <strong>Two-factor authentication:</strong> your authenticator secret (encrypted) and
          hashed recovery codes.
        </li>
        <li>
          <strong>Legal:</strong> which version of these terms you accepted, and when.
        </li>
      </UL>
      <H3>Repositories you connect</H3>
      <UL>
        <li>
          The GitHub installation (account name and type), and the names, ids and visibility of the
          repositories you choose.
        </li>
        <li>
          Pull-request details: number, title, author&apos;s GitHub username, branch names and
          commit ids.
        </li>
        <li>
          The changed code. We download it to review the pull request and delete the copy right
          after.
        </li>
        <li>
          Git history statistics used for the risk score, such as how often files change and whether
          they have tests.
        </li>
        <li>
          Results: findings, risk scores, proposed fixes and the output of the tests that checked
          them.
        </li>
        <li>
          <strong>Code index (only if AI context is turned on):</strong> pieces of your
          repository&apos;s source files and their embeddings. These give the AI reviewer context
          about related code.
        </li>
      </UL>
      <H3>Technical data</H3>
      <UL>
        <li>
          Server logs: the time, the page or API path, the response status, a request id, and your
          IP address and browser user agent. Cookies, tokens and passwords are always removed before
          logging.
        </li>
        <li>
          Rate-limit counters, keyed by IP address or account, to stop password guessing and abuse.
        </li>
      </UL>
      <P>
        We do <strong>not</strong> collect payment details, location, contacts, or data about your
        use for profiling. We use no analytics or advertising tools.
      </P>

      <H2 id="use">3. How we use it, and why we may</H2>
      <Table
        head={['Purpose', 'Data', 'Legal basis (GDPR)']}
        rows={[
          [
            'Sign you in and keep your account secure',
            'Account data, logs',
            'Contract; legitimate interest in security',
          ],
          [
            'Review pull requests, score risk, propose and test fixes',
            'Repository data',
            'Contract',
          ],
          [
            'Prevent abuse and keep the service running',
            'Logs, rate-limit counters',
            'Legitimate interest',
          ],
          [
            'Record that you accepted our terms',
            'Terms version and date',
            'Legal obligation; legitimate interest',
          ],
          ['Answer your requests', 'What you send us', 'Contract; legal obligation'],
        ]}
      />
      <P>
        We do not sell or rent personal data, share it for advertising, or use it for automated
        decisions with legal or similarly significant effects.
      </P>

      <H2 id="ai">4. AI processing</H2>
      <P>
        If the operator has turned AI review on, the changed code and related code snippets of a
        pull request are sent to Google&apos;s Gemini API to find likely bugs and draft fixes.
        Faultline only runs AI features on Google&apos;s paid API tier. Under its terms, Google does
        not use prompts or responses to improve its products. It keeps them briefly to detect abuse.
      </P>
      <P>
        We do not train any AI model on your code or data, and we do not let others do so.
        Everything the AI writes is labeled as AI-generated. See the{' '}
        <Link
          to="/legal/ai"
          className="font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300"
        >
          AI disclosure
        </Link>
        .
      </P>

      <H2 id="retention">5. How long we keep it</H2>
      <Table
        head={['Data', 'Kept for']}
        rows={[
          [
            'Analyses, findings, fixes and test output',
            `${RETENTION.analysisDays} days, then deleted automatically`,
          ],
          [
            'Data of repositories you uninstall or remove (including the code index)',
            `${RETENTION.inactiveRepoDays} days after removal, then deleted automatically`,
          ],
          ['Downloaded code for a review or a fix test', 'Deleted when that job ends'],
          ['Test sandbox containers', 'Deleted when each test run ends'],
          ['Your account', 'Until you delete it (Settings → Delete account)'],
          ['Rate-limit counters', '15 minutes'],
          [
            'Server logs',
            'Rotated by size (at most 50 MB per service); older entries are overwritten',
          ],
        ]}
      />
      <P>
        Our database provider may keep encrypted backups for a short time after deletion, according
        to its own retention schedule.
      </P>

      <H2 id="sharing">6. Who we share it with</H2>
      <P>
        Only with the service providers that run Faultline for us, under contracts that require them
        to protect it. They are listed on the{' '}
        <Link
          to="/legal/subprocessors"
          className="font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300"
        >
          sub-processors page
        </Link>
        . We may also disclose data if the law requires it, and then only as much as required.
        Findings and fixes are posted only to the repositories they belong to.
      </P>

      <H2 id="transfers">7. International transfers</H2>
      <P>
        Some providers process data outside your country, for example in the United States. Where
        the GDPR or UK GDPR applies, these transfers rely on the providers&apos; Standard
        Contractual Clauses or an adequacy decision.
      </P>

      <H2 id="rights">8. Your rights</H2>
      <P>Depending on where you live, you can:</P>
      <UL>
        <li>
          <strong>Get a copy of your data:</strong> Settings → Your data → Download my data (JSON).
        </li>
        <li>
          <strong>Delete your account and data:</strong> Settings → Your data → Delete account. This
          also uninstalls the Faultline App from your GitHub accounts.
        </li>
        <li>
          Correct inaccurate data, restrict or object to processing, and take your data elsewhere.
        </li>
        <li>
          Withdraw consent where we rely on it. California residents: we do not sell or share
          personal information.
        </li>
        <li>Complain to your data protection authority.</li>
      </UL>
      <P>
        For anything not covered in Settings, email <A href={mail}>{COMPANY.email}</A>. We answer
        within 30 days and may need to confirm your identity first. We will not treat you
        differently for using your rights.
      </P>

      <H2 id="cookies">9. Cookies</H2>
      <P>
        We use only cookies needed for signing in, and save your theme choice in your browser. See
        the{' '}
        <Link
          to="/legal/cookies"
          className="font-medium text-orange-700 underline underline-offset-2 dark:text-orange-300"
        >
          Cookie Policy
        </Link>
        .
      </P>

      <H2 id="security">10. Security</H2>
      <P>
        Every account needs two-factor authentication. Connections are encrypted with TLS, secrets
        are encrypted at rest, GitHub webhooks are verified, and proposed fixes are tested in
        containers with no network access. No system is perfectly secure. If a breach affects your
        data, we will tell you and the authorities as the law requires.
      </P>

      <H2 id="children">11. Children</H2>
      <P>
        Faultline is a tool for software developers and is not directed at children. We do not
        knowingly collect children&apos;s data. If you believe a child has given us data, contact us
        and we will delete it.
      </P>

      <H2 id="changes">12. Changes</H2>
      <P>
        If we change this policy in a way that matters, we update the effective date and ask you to
        accept the new version the next time you sign in. Earlier versions are available on request.
      </P>

      <H2 id="contact">13. Contact</H2>
      <P>
        {COMPANY.name}, {COMPANY.address}. Email: <A href={mail}>{COMPANY.email}</A>.
      </P>
    </LegalLayout>
  );
}
