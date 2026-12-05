// Servidor da custom UI (Homebridge Config UI X): fluxo OAuth Miele e descoberta de bebidas.
// Os tokens ficam em <storagePath>/miele-coffee-tokens.json; nunca são enviados para o browser.
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { HomebridgePluginUiServer, RequestError } from '@homebridge/plugin-ui-utils';

import { buildAuthorizeUrl, exchangeCode, parseRedirect } from '../dist/oauth.js';
import { MieleClient } from '../dist/mieleClient.js';
import { TokenStore } from '../dist/tokenStore.js';
import { COFFEE_SYSTEM_TYPE, DEFAULT_REDIRECT_URI, TOKEN_FILE } from '../dist/settings.js';

const silentLog = {
  info: () => {},
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
  debug: () => {},
};

class MieleCoffeeUiServer extends HomebridgePluginUiServer {
  constructor() {
    super();
    this.tokenStore = new TokenStore(join(this.homebridgeStoragePath, TOKEN_FILE));
    this.pendingState = null;

    this.onRequest('/status', () => this.status());
    this.onRequest('/auth-url', (cfg) => this.authUrl(cfg));
    this.onRequest('/exchange', (payload) => this.exchange(payload));
    this.onRequest('/devices', (cfg) => this.devices(cfg));
    this.onRequest('/programs', (payload) => this.programs(payload));
    this.onRequest('/logout', () => {
      this.tokenStore.clear();
      return { ok: true };
    });

    this.ready();
  }

  oauthOptions(cfg) {
    if (!cfg || !cfg.clientId || !cfg.clientSecret) {
      throw new RequestError('Preencha o Client ID e o Client Secret primeiro.', { status: 400 });
    }
    return {
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      provider: cfg.authProvider || 'new',
      redirectUri: cfg.redirectUri || DEFAULT_REDIRECT_URI,
      country: cfg.country,
    };
  }

  client(cfg) {
    const client = new MieleClient({
      oauth: this.oauthOptions(cfg),
      tokenStore: this.tokenStore,
      log: silentLog,
      language: cfg.language || 'pt',
    });
    if (!client.hasTokens()) {
      throw new RequestError('Ainda não fez o login Miele.', { status: 400 });
    }
    return client;
  }

  status() {
    const tokens = this.tokenStore.load();
    return { authorized: Boolean(tokens), expiresAt: tokens ? tokens.expiresAt : null };
  }

  authUrl(cfg) {
    const opts = this.oauthOptions(cfg);
    this.pendingState = randomBytes(16).toString('hex');
    return { url: buildAuthorizeUrl(opts, this.pendingState), redirectUri: opts.redirectUri };
  }

  async exchange({ config, redirect }) {
    const opts = this.oauthOptions(config);
    let parsed;
    try {
      parsed = parseRedirect(String(redirect || ''));
    } catch (err) {
      throw new RequestError(err.message, { status: 400 });
    }
    if (parsed.state && parsed.state !== this.pendingState) {
      throw new RequestError('O "state" não corresponde. Clique de novo em "Login Miele" e repita.', { status: 400 });
    }
    try {
      const tokens = await exchangeCode(opts, parsed.code);
      this.tokenStore.save(tokens);
      this.pendingState = null;
      return { ok: true };
    } catch (err) {
      throw new RequestError(`A Miele recusou o código: ${err.message}`, { status: 400 });
    }
  }

  async devices(cfg) {
    try {
      const devices = await this.client(cfg).getDevices();
      return Object.entries(devices).map(([id, d]) => ({
        id,
        name: d.ident?.deviceName || d.ident?.type?.value_localized || id,
        type: d.ident?.type?.value_raw ?? null,
        typeName: d.ident?.type?.value_localized ?? null,
        isCoffee: d.ident?.type?.value_raw === COFFEE_SYSTEM_TYPE,
        mobileStart: d.state?.remoteEnable?.mobileStart ?? null,
        status: d.state?.status?.value_localized ?? null,
      }));
    } catch (err) {
      throw new RequestError(err.message, { status: 500 });
    }
  }

  async programs({ config, deviceId }) {
    try {
      return await this.client(config).getPrograms(deviceId);
    } catch (err) {
      throw new RequestError(
        `${err.message}. Lembre-se: a lista de bebidas só está disponível com o MobileStart ativo na máquina.`,
        { status: 500 },
      );
    }
  }
}

(() => new MieleCoffeeUiServer())();
