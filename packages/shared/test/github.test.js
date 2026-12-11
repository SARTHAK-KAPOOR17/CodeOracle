import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGitHubApp, decodePrivateKey } from '../src/github.js';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const b64 = Buffer.from(privateKey).toString('base64');

describe('decodePrivateKey', () => {
  it('decodes a base64 PEM', () => {
    expect(decodePrivateKey(b64)).toContain('BEGIN RSA PRIVATE KEY');
  });

  it('rejects garbage without echoing it', () => {
    expect(() => decodePrivateKey('c3VwZXItc2VjcmV0')).toThrow(/not a base64-encoded PEM/);
    expect(() => decodePrivateKey('c3VwZXItc2VjcmV0')).not.toThrow(/super-secret/);
  });
});

describe('createGitHubApp', () => {
  it('builds an encoded install URL', () => {
    const gh = createGitHubApp({ appId: 1, privateKeyBase64: b64, slug: 'faultline-dev' });
    expect(gh.installUrl()).toBe('https://github.com/apps/faultline-dev/installations/new');
  });
});
