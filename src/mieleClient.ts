import { API_BASE_URL, REQUEST_TIMEOUT_MS, TOKEN_REFRESH_MARGIN_MS, USER_AGENT } from './settings.js';
import { MieleApiError, NotAuthorizedError } from './errors.js';
import { refreshTokens, type OAuthOptions } from './oauth.js';
import type { TokenStore } from './tokenStore.js';
import type {
  FetchFn,
  Log,
  MieleActions,
  MieleDeviceState,
  MieleDevices,
  MieleProgram,
  MieleTokens,
} from './types.js';

export interface MieleClientOptions {
  oauth: OAuthOptions;
  tokenStore: TokenStore;
  log: Log;
  /** Código de língua para Accept-Language (ex. "pt", "en"). */
  language?: string;
  fetch?: FetchFn;
  now?: () => number;
}

interface RequestOptions {
  body?: unknown;
  /**
   * Repetir uma vez após renovar o token se a resposta for 401.
   * Só para pedidos de leitura: os comandos (bebidas, ligar/desligar) nunca se repetem.
   */
  retryOn401: boolean;
}

/** Cliente REST da Miele 3rd Party API, com renovação automática do token. */
export class MieleClient {
  private tokens: MieleTokens | null;
  private refreshing: Promise<MieleTokens> | null = null;
  private readonly doFetch: FetchFn;
  private readonly now: () => number;

  constructor(private readonly opts: MieleClientOptions) {
    this.tokens = opts.tokenStore.load();
    this.doFetch = opts.fetch ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  hasTokens(): boolean {
    return this.tokens !== null;
  }

  /** Volta a ler os tokens do disco (ex. depois de um novo login na UI). */
  reloadTokens(): void {
    this.tokens = this.opts.tokenStore.load();
  }

  // ---- Endpoints ----

  getDevices(): Promise<MieleDevices> {
    return this.request<MieleDevices>('GET', '/devices', { retryOn401: true });
  }

  /** Estado fresco de um aparelho (usado antes de cada bebida, nunca a cache). */
  getDeviceState(deviceId: string): Promise<MieleDeviceState> {
    return this.request<MieleDeviceState>('GET', `/devices/${enc(deviceId)}/state`, { retryOn401: true });
  }

  getActions(deviceId: string): Promise<MieleActions> {
    return this.request<MieleActions>('GET', `/devices/${enc(deviceId)}/actions`, { retryOn401: true });
  }

  /** Executa uma ação (ex. { powerOn: true }). Sem repetição automática. */
  async setAction(deviceId: string, action: Partial<MieleActions>): Promise<void> {
    await this.request('PUT', `/devices/${enc(deviceId)}/actions`, { body: action, retryOn401: false });
  }

  /** Programas/bebidas que a máquina aceita (só com MobileStart/MobileControl ativo). */
  getPrograms(deviceId: string): Promise<MieleProgram[]> {
    return this.request<MieleProgram[]>('GET', `/devices/${enc(deviceId)}/programs`, { retryOn401: true });
  }

  /** Inicia um programa (bebida). Sem repetição automática, em caso nenhum. */
  async startProgram(deviceId: string, programId: number): Promise<void> {
    await this.request('PUT', `/devices/${enc(deviceId)}/programs`, { body: { programId }, retryOn401: false });
  }

  /** Abre a ligação SSE para todos os aparelhos. Quem chama lê e fecha o stream. */
  async openEventStream(signal: AbortSignal): Promise<Response> {
    const doOpen = async () => this.doFetch(`${API_BASE_URL}/devices/all/events`, {
      method: 'GET',
      headers: {
        ...this.baseHeaders(await this.getAccessToken()),
        Accept: 'text/event-stream',
      },
      signal,
    });
    let res = await doOpen();
    if (res.status === 401) {
      await res.body?.cancel();
      await this.refresh(true);
      res = await doOpen();
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new MieleApiError(res.status, text, '/devices/all/events');
    }
    return res;
  }

  // ---- Tokens ----

  async getAccessToken(): Promise<string> {
    if (!this.tokens) {
      throw new NotAuthorizedError();
    }
    if (this.tokens.expiresAt - this.now() < TOKEN_REFRESH_MARGIN_MS) {
      return (await this.refresh(false)).accessToken;
    }
    return this.tokens.accessToken;
  }

  /** Renova o token. Pedidos simultâneos partilham a mesma renovação. */
  async refresh(force: boolean): Promise<MieleTokens> {
    if (!this.tokens) {
      throw new NotAuthorizedError();
    }
    if (!force && this.tokens.expiresAt - this.now() >= TOKEN_REFRESH_MARGIN_MS) {
      return this.tokens;
    }
    if (!this.refreshing) {
      const current = this.tokens;
      this.refreshing = (async () => {
        try {
          const fresh = await refreshTokens({ ...this.opts.oauth, fetch: this.doFetch }, current.refreshToken);
          this.tokens = fresh;
          this.opts.tokenStore.save(fresh);
          this.opts.log.debug('Token Miele renovado.');
          return fresh;
        } catch (err) {
          if (err instanceof MieleApiError && (err.status === 400 || err.status === 401)) {
            // Refresh token inválido/expirado: é preciso novo login.
            this.tokens = null;
            throw new NotAuthorizedError(
              'O refresh token da Miele já não é válido. Abra as definições do plugin e faça novamente o login Miele.',
            );
          }
          throw err;
        } finally {
          this.refreshing = null;
        }
      })();
    }
    return this.refreshing;
  }

  // ---- HTTP ----

  private baseHeaders(accessToken: string): Record<string, string> {
    return {
      Authorization: `Bearer ${accessToken}`,
      'Accept-Language': this.opts.language ?? 'en',
      'User-Agent': USER_AGENT,
    };
  }

  private async request<T = void>(method: 'GET' | 'PUT', path: string, options: RequestOptions): Promise<T> {
    const send = async () => {
      const headers: Record<string, string> = {
        ...this.baseHeaders(await this.getAccessToken()),
        Accept: 'application/json',
      };
      if (options.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      return this.doFetch(`${API_BASE_URL}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    };

    let res = await send();
    if (res.status === 401 && options.retryOn401) {
      await res.body?.cancel();
      await this.refresh(true);
      res = await send();
    }

    const text = await res.text();
    if (!res.ok) {
      throw new MieleApiError(res.status, text, `${method} ${path}`);
    }
    if (!text) {
      return undefined as T;
    }
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined as T;
    }
  }
}

function enc(deviceId: string): string {
  return encodeURIComponent(deviceId);
}
