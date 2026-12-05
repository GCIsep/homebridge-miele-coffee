/** Nome da plataforma usado no config.json ("platform": "MieleCoffee"). */
export const PLATFORM_NAME = 'MieleCoffee';

/** Tem de ser igual ao "name" do package.json. */
export const PLUGIN_NAME = 'homebridge-miele-coffee';

export const PLUGIN_VERSION = '0.1.0-beta.0';

/** Base da Miele 3rd Party API (os docs referem caminhos /v1/...). */
export const API_BASE_URL = 'https://api.mcs3.miele.com/v1';

/** Ficheiro de tokens, dentro de api.user.storagePath(). Nunca no config.json. */
export const TOKEN_FILE = 'miele-coffee-tokens.json';

/** ident.type.value_raw para "Coffee System" (confirmar com GET /devices). */
export const COFFEE_SYSTEM_TYPE = 17;

/** Valor de state.status.value_raw quando o aparelho está desligado. */
export const STATUS_OFF = 1;

export type AuthProviderName = 'new' | 'legacy';

export interface AuthProvider {
  authorizeUrl: string;
  tokenUrl: string;
  /** Scopes separados por espaço; undefined = o fornecedor não usa scopes. */
  scope?: string;
}

/**
 * Fornecedores OAuth2 da Miele (developer.miele.com/docs/authorization).
 * O "new" é o recomendado e está disponível em Portugal e no resto da UE;
 * o "legacy" serve os restantes países.
 */
export const AUTH_PROVIDERS: Record<AuthProviderName, AuthProvider> = {
  new: {
    authorizeUrl: 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/auth',
    tokenUrl: 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/token',
    scope: 'openid mcs_thirdparty_read mcs_thirdparty_write',
  },
  legacy: {
    authorizeUrl: 'https://api.mcs3.miele.com/thirdparty/login',
    tokenUrl: 'https://api.mcs3.miele.com/thirdparty/token',
  },
};

/** Redirect URI por omissão: o browser não abre nada, o utilizador cola o URL na UI. */
export const DEFAULT_REDIRECT_URI = 'http://localhost/miele-coffee-callback';

/** Margem para renovar o token antes de expirar. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Tempo máximo de um pedido REST. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** Polling de recurso enquanto o SSE estiver em baixo. */
export const FALLBACK_POLL_MS = 60_000;

/** Depois de um pedido de bebida, ignorar novos pedidos à mesma máquina durante este tempo. */
export const START_COOLDOWN_MS = 60_000;

/** O interruptor de bebida volta a off ao fim deste tempo. */
export const SWITCH_RESET_MS = 1_000;

export const USER_AGENT = `${PLUGIN_NAME}/${PLUGIN_VERSION}`;
