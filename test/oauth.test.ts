import { describe, expect, it } from 'vitest';
import { buildAuthorizeUrl, exchangeCode, parseRedirect } from '../src/oauth.js';
import { AUTH_PROVIDERS } from '../src/settings.js';
import { json, mockFetch } from './helpers.js';

const opts = { clientId: 'cid', clientSecret: 'secret', provider: 'new' as const, redirectUri: 'http://localhost/cb' };

describe('oauth', () => {
  it('monta o URL de autorização com scopes', () => {
    const url = new URL(buildAuthorizeUrl(opts, 'st'));
    expect(url.origin + url.pathname).toBe(AUTH_PROVIDERS.new.authorizeUrl);
    expect(url.searchParams.get('client_id')).toBe('cid');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost/cb');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('scope')).toContain('openid');
  });

  it('lê code e state do URL colado', () => {
    expect(parseRedirect(' http://localhost/cb?code=abc&state=st ')).toEqual({ code: 'abc', state: 'st' });
    expect(parseRedirect('abc')).toEqual({ code: 'abc' });
    expect(() => parseRedirect('http://localhost/cb?error=access_denied')).toThrow(/access_denied/);
    expect(() => parseRedirect('http://localhost/cb')).toThrow(/code/);
  });

  it('troca o código por tokens', async () => {
    const { fetch, calls } = mockFetch(() => json({ access_token: 'a', refresh_token: 'r', expires_in: 100 }));
    const t = await exchangeCode({ ...opts, fetch }, 'abc');
    expect(t.accessToken).toBe('a');
    expect(t.refreshToken).toBe('r');
    const form = new URLSearchParams(calls[0].body);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('code')).toBe('abc');
    expect(form.get('redirect_uri')).toBe('http://localhost/cb');
    expect(form.get('client_secret')).toBe('secret');
  });
});
