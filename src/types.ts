import type { PlatformConfig } from 'homebridge';
import type { AuthProviderName } from './settings.js';

// ---- Formatos da Miele 3rd Party API (parciais; só o que o plugin usa) ----

export interface MieleLocalizedValue {
  value_raw: number | string | null;
  value_localized: string | null;
  key_localized?: string | null;
}

export interface MieleRemoteEnable {
  fullRemoteControl?: boolean;
  smartGrid?: boolean;
  mobileStart?: boolean;
}

export interface MieleDeviceState {
  ProgramID?: MieleLocalizedValue;
  status?: MieleLocalizedValue;
  programType?: MieleLocalizedValue;
  programPhase?: MieleLocalizedValue;
  remoteEnable?: MieleRemoteEnable;
  [key: string]: unknown;
}

export interface MieleDeviceIdent {
  type?: MieleLocalizedValue;
  deviceName?: string;
  deviceIdentLabel?: {
    fabNumber?: string;
    techType?: string;
    matNumber?: string;
  };
  xkmIdentLabel?: {
    techType?: string;
    releaseVersion?: string;
  };
}

export interface MieleDevice {
  ident?: MieleDeviceIdent;
  state?: MieleDeviceState;
}

/** GET /devices devolve um objeto indexado pelo deviceId. */
export type MieleDevices = Record<string, MieleDevice>;

export interface MieleActions {
  powerOn?: boolean;
  powerOff?: boolean;
  processAction?: number[];
  [key: string]: unknown;
}

export interface MieleProgram {
  programId: number;
  program: string;
  parameters?: Record<string, unknown>;
}

export interface MieleTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  /** Instante de expiração do access token (ms desde a época). */
  expiresAt: number;
}

// ---- Configuração do plugin ----

export interface BeverageConfig {
  name: string;
  programId: number;
  /** Se omitido, a bebida aparece em todas as máquinas. */
  deviceId?: string;
}

export interface ScheduleConfig {
  /** "HH:MM", hora local do sistema. */
  time: string;
  /** 0 = domingo … 6 = sábado (7 também é aceite como domingo). Omitido = todos os dias. */
  days?: number[];
  /** Nome da bebida, igual a um dos "beverages". */
  beverage: string;
  deviceId?: string;
  enabled?: boolean;
}

export interface MieleCoffeeConfig extends PlatformConfig {
  clientId?: string;
  clientSecret?: string;
  language?: string;
  authProvider?: AuthProviderName;
  country?: string;
  redirectUri?: string;
  beverages?: BeverageConfig[];
  schedules?: ScheduleConfig[];
  exposePowerSwitch?: boolean;
}

/** Subconjunto do logger da Homebridge, para poder usar o cliente fora dela (UI, testes). */
export interface Log {
  info(message: string, ...params: unknown[]): void;
  warn(message: string, ...params: unknown[]): void;
  error(message: string, ...params: unknown[]): void;
  debug(message: string, ...params: unknown[]): void;
}

export type FetchFn = typeof fetch;
