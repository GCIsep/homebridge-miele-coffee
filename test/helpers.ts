import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { TokenStore } from '../src/tokenStore.js';
import type { Log, MieleTokens } from '../src/types.js';

export function makeLog(): Log & { lines: { level: string; msg: string }[] } {
  const lines: { level: string; msg: string }[] = [];
  const at = (level: string) => vi.fn((msg: string) => {
    lines.push({ level, msg });
  });
  return { lines, info: at('info'), warn: at('warn'), error: at('error'), debug: at('debug') };
}

export function makeTokenStore(tokens: Partial<MieleTokens> | null): TokenStore {
  const store = new TokenStore(join(mkdtempSync(join(tmpdir(), 'miele-test-')), 'tokens.json'));
  if (tokens) {
    store.save({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      tokenType: 'Bearer',
      expiresAt: Date.now() + 3600_000,
      ...tokens,
    });
  }
  return store;
}

export interface Call {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
}

type Route = (call: Call) => Response | Promise<Response> | undefined;

/** fetch simulado: cada rota devolve uma Response ou undefined (próxima rota). Sem rede real. */
export function mockFetch(...routes: Route[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? 'GET',
      url: String(input),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };
    calls.push(call);
    for (const route of routes) {
      const res = await route(call);
      if (res) {
        return res;
      }
    }
    throw new Error(`Pedido não simulado: ${call.method} ${call.url}`);
  });
  return { fetch: fn as unknown as typeof fetch, calls };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
