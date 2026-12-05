import { AUTH_PROVIDERS, REQUEST_TIMEOUT_MS, USER_AGENT, type AuthProviderName } from './settings.js';
import { MieleApiError } from './errors.js';
import type { FetchFn, MieleTokens } from './types.js';

export interface OAuthOptions {
  clientId: string;
  clientSecret: string;
  provider: AuthProviderName;
  redirectUri: string;
  /** Só para o fornecedor "legacy": país da conta Miele, ex. "pt-PT". */
  country?: string;
  fetch?: FetchFn;
}

/** URL para onde o utilizador é enviado para fazer login na Miele (Authorization Code Grant). */
export function buildAuthorizeUrl(opts: OAuthOptions, state: string): string {
  const provider = AUTH_PROVIDERS[opts.provider];
  const url = new URL(provider.authorizeUrl);
  url.searchParams.set('client_id', opts.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('state', state);
  if (provider.scope) {
    url.searchParams.set('scope', provider.scope);
  }
  if (opts.provider === 'legacy' && opts.country) {
    url.searchParams.set('vgInformationSelector', opts.country);
  }
  return url.toString();
}

/**
 * Extrai "code" e "state" do que o utilizador colou: o URL completo de redirecionamento
 * ou só o código.
 */
export function parseRedirect(input: string): { code: string; state?: string } {
  const text = input.trim();
  if (/^https?:\/\//i.test(text)) {
    const url = new URL(text);
    const error = url.searchParams.get('error');
    if (error) {
      throw new Error(`A Miele devolveu um erro: ${error} ${url.searchParams.get('error_description') ?? ''}`.trim());
    }
    const code = url.searchParams.get('code');
    if (!code) {
      throw new Error('O URL colado não tem o parâmetro "code".');
    }
    return { code, state: url.searchParams.get('state') ?? undefined };
  }
  if (!text) {
    throw new Error('Cole o URL para onde o browser foi enviado depois do login.');
  }
  return { code: text };
}

async function tokenRequest(opts: OAuthOptions, params: Record<string, string>): Promise<MieleTokens> {
  const provider = AUTH_PROVIDERS[opts.provider];
  const doFetch = opts.fetch ?? fetch;
  const body = new URLSearchParams({
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    ...params,
  });
  if (opts.provider === 'legacy' && opts.country) {
    body.set('vg', opts.country);
  }
  const res = await doFetch(provider.tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': USER_AGENT,
    },
    body: body.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) {
    // Não incluir o corpo do pedido (tem o secret); a resposta de erro do servidor não tem tokens.
    throw new MieleApiError(res.status, text, 'token');
  }
  const json = JSON.parse(text) as {
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
  };
  if (!json.access_token || !json.refresh_token) {
    throw new Error('Resposta de token da Miele sem access_token/refresh_token.');
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    tokenType: json.token_type ?? 'Bearer',
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
}

export function exchangeCode(opts: OAuthOptions, code: string): Promise<MieleTokens> {
  return tokenRequest(opts, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: opts.redirectUri,
  });
}

export function refreshTokens(opts: OAuthOptions, refreshToken: string): Promise<MieleTokens> {
  return tokenRequest(opts, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
}
