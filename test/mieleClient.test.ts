import { describe, expect, it } from 'vitest';
import { MieleClient } from '../src/mieleClient.js';
import { MieleApiError, NotAuthorizedError } from '../src/errors.js';
import { AUTH_PROVIDERS } from '../src/settings.js';
import { json, makeLog, makeTokenStore, mockFetch, type Call } from './helpers.js';

const oauth = {
  clientId: 'cid',
  clientSecret: 'secret',
  provider: 'new' as const,
  redirectUri: 'http://localhost/cb',
};

const tokenRoute = (status = 200) => (c: Call) => c.url === AUTH_PROVIDERS.new.tokenUrl
  ? json(status === 200
    ? { access_token: 'access-2', refresh_token: 'refresh-2', token_type: 'Bearer', expires_in: 86400 }
    : { error: 'invalid_grant' }, status)
  : undefined;

const devices = {
  '000123': {
    ident: { type: { value_raw: 17, value_localized: 'Coffee System' }, deviceName: '' },
    state: { remoteEnable: { mobileStart: true }, status: { value_raw: 1, value_localized: 'Off' } },
  },
};

describe('MieleClient', () => {
  it('envia o token e o Accept-Language', async () => {
    const { fetch, calls } = mockFetch((c) => c.url.endsWith('/v1/devices') ? json(devices) : undefined);
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({}), log: makeLog(), language: 'pt', fetch });
    expect(await client.getDevices()).toEqual(devices);
    expect(calls[0].headers.authorization).toBe('Bearer access-1');
    expect(calls[0].headers['accept-language']).toBe('pt');
  });

  it('renova o token quando está perto de expirar e guarda-o', async () => {
    const store = makeTokenStore({ expiresAt: Date.now() + 60_000 });
    const { fetch, calls } = mockFetch(tokenRoute(), (c) => c.url.endsWith('/devices') ? json(devices) : undefined);
    const client = new MieleClient({ oauth, tokenStore: store, log: makeLog(), fetch });
    await client.getDevices();
    expect(calls[0].url).toBe(AUTH_PROVIDERS.new.tokenUrl);
    const form = new URLSearchParams(calls[0].body);
    expect(form.get('grant_type')).toBe('refresh_token');
    expect(form.get('refresh_token')).toBe('refresh-1');
    expect(calls[1].headers.authorization).toBe('Bearer access-2');
    expect(store.load()?.refreshToken).toBe('refresh-2');
  });

  it('pedidos simultâneos partilham uma única renovação', async () => {
    const { fetch, calls } = mockFetch(tokenRoute(), (c) => c.url.includes('/devices') ? json({}) : undefined);
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({ expiresAt: 0 }), log: makeLog(), fetch });
    await Promise.all([client.getDevices(), client.getDeviceState('a'), client.getActions('a')]);
    expect(calls.filter((c) => c.url === AUTH_PROVIDERS.new.tokenUrl)).toHaveLength(1);
  });

  it('leitura com 401: renova e repete uma vez', async () => {
    let n = 0;
    const { fetch, calls } = mockFetch(tokenRoute(), (c) => {
      if (!c.url.endsWith('/state')) {
        return undefined;
      }
      n++;
      return n === 1 ? json({}, 401) : json({ remoteEnable: { mobileStart: true } });
    });
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({}), log: makeLog(), fetch });
    const state = await client.getDeviceState('000123');
    expect(state.remoteEnable?.mobileStart).toBe(true);
    expect(calls.map((c) => c.url.split('/').pop())).toEqual(['state', 'token', 'state']);
  });

  it('início de bebida com 401: não repete', async () => {
    const { fetch, calls } = mockFetch(tokenRoute(), (c) => c.url.endsWith('/programs') ? json({}, 401) : undefined);
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({}), log: makeLog(), fetch });
    await expect(client.startProgram('000123', 24)).rejects.toBeInstanceOf(MieleApiError);
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
  });

  it('início de bebida envia { programId } por PUT', async () => {
    const { fetch, calls } = mockFetch((c) => c.url.endsWith('/devices/000123/programs') ? new Response(null, { status: 204 }) : undefined);
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({}), log: makeLog(), fetch });
    await client.startProgram('000123', 24);
    expect(calls[0].method).toBe('PUT');
    expect(JSON.parse(calls[0].body!)).toEqual({ programId: 24 });
  });

  it('erro da máquina (uso manual) é devolvido como MieleApiError com o corpo', async () => {
    const { fetch } = mockFetch((c) => c.url.endsWith('/programs') ? json({ message: 'Device is in use' }, 400) : undefined);
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({}), log: makeLog(), fetch });
    const err = await client.startProgram('000123', 24).catch((e) => e);
    expect(err).toBeInstanceOf(MieleApiError);
    expect(err.status).toBe(400);
    expect(err.body).toContain('Device is in use');
  });

  it('refresh token inválido → NotAuthorizedError', async () => {
    const { fetch } = mockFetch(tokenRoute(400));
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore({ expiresAt: 0 }), log: makeLog(), fetch });
    await expect(client.getDevices()).rejects.toBeInstanceOf(NotAuthorizedError);
    expect(client.hasTokens()).toBe(false);
  });

  it('sem tokens → NotAuthorizedError sem pedidos à rede', async () => {
    const { fetch, calls } = mockFetch();
    const client = new MieleClient({ oauth, tokenStore: makeTokenStore(null), log: makeLog(), fetch });
    await expect(client.getDevices()).rejects.toBeInstanceOf(NotAuthorizedError);
    expect(calls).toHaveLength(0);
  });
});
