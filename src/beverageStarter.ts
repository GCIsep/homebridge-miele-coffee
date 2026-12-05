import { START_COOLDOWN_MS } from './settings.js';
import { errorMessage, MieleApiError, NotAuthorizedError } from './errors.js';
import type { MieleClient } from './mieleClient.js';
import type { BeverageConfig, Log } from './types.js';

export type StartOutcome =
  | 'started'
  | 'mobileStartOff'
  | 'busy'
  | 'cooldown'
  | 'notAuthorized'
  | 'refused'
  | 'error';

export interface BeverageStarterOptions {
  cooldownMs?: number;
  now?: () => number;
}

/**
 * Lógica de segurança para iniciar uma bebida:
 *  1. só um pedido de cada vez por máquina, e um período de espera depois de um pedido;
 *  2. lê o estado fresco da API e só continua se o MobileStart estiver ativo;
 *  3. envia o pedido UMA vez; em caso de erro regista no log e não repete.
 */
export class BeverageStarter {
  private readonly inFlight = new Set<string>();
  private readonly lastAttempt = new Map<string, number>();
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(
    private readonly client: Pick<MieleClient, 'getDeviceState' | 'startProgram'>,
    private readonly log: Log,
    opts: BeverageStarterOptions = {},
  ) {
    this.cooldownMs = opts.cooldownMs ?? START_COOLDOWN_MS;
    this.now = opts.now ?? Date.now;
  }

  async start(deviceId: string, machineName: string, beverage: BeverageConfig, source: string): Promise<StartOutcome> {
    const label = `[${machineName}] ${beverage.name} (${source})`;

    if (this.inFlight.has(deviceId)) {
      this.log.warn(`${label}: já há um pedido em curso para esta máquina; ignorado.`);
      return 'busy';
    }
    const last = this.lastAttempt.get(deviceId);
    if (last !== undefined && this.now() - last < this.cooldownMs) {
      const wait = Math.ceil((this.cooldownMs - (this.now() - last)) / 1000);
      this.log.warn(`${label}: pedido ignorado; houve outro pedido há pouco (aguarde ${wait} s).`);
      return 'cooldown';
    }

    this.inFlight.add(deviceId);
    try {
      // 1) Estado fresco (nunca a cache) para confirmar o MobileStart.
      let mobileStart: boolean | undefined;
      try {
        const state = await this.client.getDeviceState(deviceId);
        mobileStart = state.remoteEnable?.mobileStart;
      } catch (err) {
        return this.handleError(deviceId, label, 'ao ler o estado da máquina', err, false);
      }
      if (mobileStart !== true) {
        this.log.warn(
          `${label}: MobileStart não está ativo na máquina; bebida NÃO iniciada. ` +
          'Ative o MobileStart na própria máquina (com a chávena colocada) antes do horário.',
        );
        return 'mobileStartOff';
      }

      // 2) Um único pedido de início. Sem repetições.
      this.log.info(`${label}: a iniciar (programId ${beverage.programId}).`);
      try {
        await this.client.startProgram(deviceId, beverage.programId);
      } catch (err) {
        return this.handleError(deviceId, label, 'ao iniciar a bebida', err, true);
      }
      this.lastAttempt.set(deviceId, this.now());
      this.log.info(`${label}: bebida iniciada.`);
      return 'started';
    } finally {
      this.inFlight.delete(deviceId);
    }
  }

  private handleError(
    deviceId: string,
    label: string,
    when: string,
    err: unknown,
    wasStartRequest: boolean,
  ): StartOutcome {
    if (err instanceof NotAuthorizedError) {
      this.log.error(`${label}: ${err.message}`);
      return 'notAuthorized';
    }
    if (err instanceof MieleApiError && err.status >= 400 && err.status < 500) {
      if (err.status === 401) {
        this.log.error(`${label}: token Miele rejeitado ${when}; o pedido não foi repetido. ${errorMessage(err)}`);
        return 'notAuthorized';
      }
      // O pedido chegou à Miele e foi recusado: a bebida não foi iniciada.
      this.log.error(
        `${label}: a máquina/API recusou o pedido ${when} (HTTP ${err.status}). ` +
        'Causas possíveis: máquina a ser usada manualmente, ocupada ou desligada, falta de água/café/leite, ' +
        `ou o MobileStart expirou. Resposta: ${err.body || '(vazia)'}`,
      );
      return 'refused';
    }
    // Erro de rede, timeout ou 5xx: não se sabe se o pedido chegou à máquina.
    if (wasStartRequest) {
      // Bloquear novos pedidos durante o período de espera para não haver duas bebidas.
      this.lastAttempt.set(deviceId, this.now());
    }
    this.log.error(
      `${label}: erro ${when}: ${errorMessage(err)}. ` +
      (wasStartRequest ? 'Não se sabe se a bebida começou; o pedido NÃO foi repetido.' : 'Bebida não iniciada.'),
    );
    return 'error';
  }
}
