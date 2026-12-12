/**
 * Who runs Faultline. FILL IN BEFORE LAUNCH: every value in [BRACKETS] is a placeholder and is
 * shown on the legal pages as-is. See docs/LEGAL.md for the launch checklist.
 */
export const COMPANY = Object.freeze({
  name: '[OPERATOR NAME]', // person or company that runs this Faultline instance
  email: '[CONTACT EMAIL]', // privacy, data requests, copyright notices, support
  address: '[POSTAL ADDRESS]',
  jurisdiction: '[COUNTRY / STATE]', // governing law in the Terms
  hosting: '[VM HOSTING PROVIDER]', // where the API, worker and analyzer run
  hostingRegion: '[REGION]',
  databaseRegion: '[ATLAS CLUSTER REGION]',
});

/** True while any placeholder is left: the legal pages show a warning banner. */
export const HAS_PLACEHOLDERS = Object.values(COMPANY).some((v) => /^\[.*\]$/.test(v));

/** Same value as LEGAL_VERSION in packages/shared/src/privacy.js (a test checks it). */
export const LEGAL_VERSION = '2026-12-12';
export const EFFECTIVE_DATE = '12 December 2026';

/** Same defaults as the worker's RETENTION_* settings. */
export const RETENTION = Object.freeze({ analysisDays: 180, inactiveRepoDays: 30 });

export const LEGAL_PAGES = [
  { to: '/legal/privacy', label: 'Privacy Policy' },
  { to: '/legal/terms', label: 'Terms of Service' },
  { to: '/legal/cookies', label: 'Cookie Policy' },
  { to: '/legal/subprocessors', label: 'Sub-processors' },
  { to: '/legal/ai', label: 'AI disclosure' },
  { to: '/legal/accessibility', label: 'Accessibility' },
  { to: '/legal/licenses', label: 'Open-source licenses' },
];
