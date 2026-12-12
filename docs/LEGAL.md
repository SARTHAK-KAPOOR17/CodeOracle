# Legal and compliance

What Faultline does in code to stay on the right side of privacy, consumer and licensing rules,
and what the **operator** (whoever runs a Faultline instance) still has to do before launch.

> This is an engineering checklist, not legal advice. Have a lawyer review the Terms and the
> Privacy Policy before you launch a public instance, especially for EU/UK or US-state users.

## 1. Before launch: operator to-do

| # | Task | Where |
|---|---|---|
| 1 | Fill in every `[PLACEHOLDER]`: operator name, contact email, postal address, governing law, hosting provider and regions. The legal pages show a "Draft" banner until this is done. | `apps/web/src/legal/company.js` |
| 2 | Choose a license for this repository and add a `LICENSE` file. Today there is none, so by default nobody else may reuse the code. | repo root |
| 3 | Use a **paid** Gemini API key (Google Cloud project with billing), then set `GEMINI_PAID_TIER=true`. On the unpaid tier Google may use prompts to improve its products, and unpaid use is not allowed for EEA/UK/Swiss end users. Without the flag, the AI review and RAG stay off. | `.env` |
| 4 | Accept the data processing terms of each sub-processor: Google Cloud DPA, MongoDB Atlas DPA, Cloudflare DPA, GitHub DPA, your VM host's DPA. Most are accepted in their consoles. | provider consoles |
| 5 | Prepare a DPA (data processing agreement) template for customers who ask; the Privacy Policy says one is available on request. | |
| 6 | US only: if you want DMCA safe harbor, register a designated agent with the US Copyright Office (online, small fee) and add the agent's details to the Terms §10. Not needed if you don't host public user content in the US. | copyright.gov |
| 7 | If you add any analytics, ads, chat widget, external font or script: update the cookie notice to ask first (opt-in, "Reject" as easy as "Accept"), keep it off until consent, and add the provider to the sub-processors page. | `CookieNotice.jsx`, `Subprocessors.jsx` |
| 8 | If you ever charge money: write a refund policy, show the full price (taxes, renewal date) before purchase, allow online cancellation as easy as sign-up, and send renewal reminders where required. The Terms promise 30 days' notice. | `Terms.jsx` §7 |
| 9 | Never add customer logos, testimonials, reviews, user counts, certifications (SOC 2, ISO 27001), uptime figures or countdown timers unless they are real and you have written permission or evidence. | landing page |

## 2. What is implemented

| Requirement | How | Code |
|---|---|---|
| Privacy Policy, Terms, Cookie Policy, sub-processors, AI disclosure, accessibility statement, open-source licenses | Public pages under `/legal/*`, linked from every footer and sign-in screen | `apps/web/src/pages/legal/` |
| Consent to terms, recorded | Sign-up needs an unticked-by-default checkbox; the API rejects sign-up without `acceptTerms: true`. GitHub sign-ups and users of an older version see `/accept-terms`. Version + timestamp stored on the user (no IP). | `routes/auth.js`, `AcceptTerms.jsx` |
| Terms enforced server-side | `/api/repos`, `/analyses`, `/stats`, `/install/url` answer `403 terms_required` until the current version is accepted. Data export and deletion never require it. | `middleware/requireTerms.js` |
| Data access | Settings → Download my data: JSON with account, installations, repos, analyses, issues, fixes. No secrets. | `GET /api/account/export` |
| Data deletion | Settings → Delete account (2FA code + typing DELETE): uninstalls the App on GitHub first, then deletes the user, installations, repos, analyses, issues, fixes and indexed code. If GitHub refuses, nothing is deleted. | `POST /api/account/delete`, `shared/src/privacy.js` |
| Retention limits | Worker job daily: analyses older than `RETENTION_ANALYSIS_DAYS` (180) and repos inactive for `RETENTION_INACTIVE_REPO_DAYS` (30) are deleted with all their data. Metrics: `faultline_retention_*`. | `worker/src/retention.js` |
| Data minimization | The GitHub profile email is no longer collected (and is removed on next sign-in). No analytics, no IP stored with terms acceptance, logs redact cookies/tokens/passwords. | `models/User.js`, `githubOAuth.js` |
| Cookie banner / trackers | No trackers exist, so there is nothing to block: a notice explains the two strictly necessary cookies. No consent is collected because none is needed (ePrivacy art. 5(3) exemption). | `CookieNotice.jsx` |
| Marketing email, unsubscribe, separate marketing consent | Not applicable: Faultline sends no email at all. The Privacy Policy says so. If you add email, add opt-in consent separate from the Terms, and an unsubscribe link in every message. | |
| No AI training on user data | AI runs only with `GEMINI_PAID_TIER=true` (paid tier: Google does not train on prompts). Faultline trains no models. | `analyzer/app/config.py` |
| AI output labeled | "AI-generated" badges on LLM findings and fixes in the dashboard; GitHub comments say "AI-generated, may be wrong"; fix PRs start with an AI notice. | `Badges.jsx`, `worker/src/github/*.js` |
| Open-source license obligations | `npm run licenses:check` and `scripts/licenses.py --check` fail CI on GPL/AGPL/SSPL/unknown licenses; `THIRD_PARTY_NOTICES.md` lists every shipped package. | `scripts/licenses.mjs` |
| Semgrep rules license | The Semgrep Registry packs (`p/javascript`, `p/secrets`) are under the Semgrep Rules License v1.0, which allows "internal business purposes" only and forbids making them "available to others as a service". Faultline now ships its own 14 rules (`faultline.yml`) and uses them by default. | `analyzer/app/tools/rules/` |
| Fonts, images, logos | System fonts only (no font downloads), original logo, Lucide icons (ISC). No customer logos. | |
| Claims | Landing copy reviewed: no fake reviews, user counts, SOC 2 or uptime claims; "free, no subscription" is true; the example comment is labeled "Example output on sample code". | `Landing.jsx` |
| Uptime | Terms §8: no uptime guarantee and no SLA. | `Terms.jsx` |
| Hidden fees, auto-renewal, cancellation | Free; Terms §7 states there are no fees, subscriptions or renewals, and what will apply if that changes. | `Terms.jsx` |
| Dark patterns | Checkboxes are never pre-ticked; "Delete account" is reachable in two clicks and needs no support contact; no confirmshaming, no fake urgency or timers (the only timer is the real 30-second authenticator window). | |
| Accessibility | WCAG 2.1 AA contrast in both themes (audited), keyboard navigation, skip link, focus rings, focus-trapped mobile menu, alt text, screen-reader table for the risk chart, reduced motion. | `index.css`, `AppShell.jsx` |
| Business contact details | Footer and every legal page show operator name, address and email (placeholders until filled in). | `SiteFooter.jsx` |
| Children | Not directed at children; the Privacy Policy says so. No age gate or parental-consent flow (by decision, see DECISIONS D19). | |

## 3. Changing the terms

1. Edit the pages in `apps/web/src/pages/legal/`.
2. For a material change, bump `LEGAL_VERSION` in **both** `packages/shared/src/privacy.js` and
   `apps/web/src/legal/company.js` (a web test fails if they differ), and update `EFFECTIVE_DATE`.
3. Every user is then asked to accept the new version before using the dashboard.
4. Keep a copy of the old version (git history is fine) so you can show what a user accepted.
