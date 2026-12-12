import { COMPANY } from '../../legal/company.js';
import LegalLayout, { A, H2, P, Table } from './LegalLayout.jsx';

export default function Cookies() {
  return (
    <LegalLayout
      title="Cookie Policy"
      summary={
        <p className="mt-2">
          Only cookies that are strictly needed to sign you in. No analytics, advertising or
          tracking cookies, and no third-party scripts, so nothing to accept or reject.
        </p>
      }
    >
      <H2 id="cookies">Cookies we set</H2>
      <Table
        head={['Name', 'Purpose', 'Lasts', 'Type']}
        rows={[
          [
            'faultline_session',
            'Keeps you signed in (httpOnly, Secure, SameSite)',
            '7 days (10 minutes until your 2FA code is entered)',
            'Strictly necessary',
          ],
          [
            'faultline_oauth_state',
            'Protects GitHub sign-in against forged requests',
            '10 minutes',
            'Strictly necessary',
          ],
        ]}
      />
      <H2 id="storage">Saved in your browser (local storage)</H2>
      <Table
        head={['Key', 'Purpose', 'Lasts']}
        rows={[
          ['faultline.theme', 'Your light, dark or system theme choice', 'Until you clear it'],
          [
            'faultline.cookieNotice',
            'Remembers that you closed the cookie notice',
            'Until you clear it',
          ],
        ]}
      />
      <P>These items never leave your browser. They are used only for the purposes above.</P>
      <H2 id="consent">Why we don&apos;t ask for consent</H2>
      <P>
        Privacy laws such as the EU ePrivacy Directive allow strictly necessary cookies and storage
        without consent. We use nothing else: no analytics, tracking pixels, ad networks, social
        widgets, embedded third-party fonts or scripts. If we ever add optional cookies or tracking,
        they will stay off until you opt in, and rejecting will be as easy as accepting.
      </P>
      <H2 id="control">Your control</H2>
      <P>
        You can delete cookies and local storage in your browser settings at any time. Without the
        session cookie you cannot stay signed in. Questions:{' '}
        <A href={`mailto:${COMPANY.email}`}>{COMPANY.email}</A>.
      </P>
    </LegalLayout>
  );
}
