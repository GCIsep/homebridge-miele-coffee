import { join } from 'node:path';
import type { API, DynamicPlatformPlugin, Logging, PlatformAccessory } from 'homebridge';

import {
  COFFEE_SYSTEM_TYPE,
  DEFAULT_REDIRECT_URI,
  FALLBACK_POLL_MS,
  PLATFORM_NAME,
  PLUGIN_NAME,
  TOKEN_FILE,
} from './settings.js';
import { MieleClient } from './mieleClient.js';
import { MieleEventStream } from './eventStream.js';
import { BeverageStarter } from './beverageStarter.js';
import { Scheduler } from './scheduler.js';
import { TokenStore } from './tokenStore.js';
import { CoffeeMachineAccessory, type CoffeeAccessoryContext } from './coffeeAccessory.js';
import { errorMessage, NotAuthorizedError } from './errors.js';
import type { BeverageConfig, MieleCoffeeConfig, MieleDevices, ScheduleConfig } from './types.js';

const DISCOVERY_RETRY_MS = 60_000;

export class MieleCoffeePlatform implements DynamicPlatformPlugin {
  readonly client: MieleClient;
  private readonly config: MieleCoffeeConfig;
  private readonly cached = new Map<string, PlatformAccessory<CoffeeAccessoryContext>>();
  private readonly machines = new Map<string, CoffeeMachineAccessory>();
  private readonly starter: BeverageStarter;
  private eventStream?: MieleEventStream;
  private scheduler?: Scheduler;
  private pollTimer?: ReturnType<typeof setInterval>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private readonly configured: boolean;

  constructor(
    readonly log: Logging,
    config: MieleCoffeeConfig,
    readonly api: API,
  ) {
    this.config = config;
    this.configured = Boolean(config.clientId && config.clientSecret);

    this.client = new MieleClient({
      oauth: {
        clientId: config.clientId ?? '',
        clientSecret: config.clientSecret ?? '',
        provider: config.authProvider ?? 'new',
        redirectUri: config.redirectUri || DEFAULT_REDIRECT_URI,
        country: config.country,
      },
      tokenStore: new TokenStore(join(api.user.storagePath(), TOKEN_FILE)),
      log,
      language: config.language || 'pt',
    });
    this.starter = new BeverageStarter(this.client, log);

    api.on('didFinishLaunching', () => {
      void this.startup();
    });
    api.on('shutdown', () => this.shutdown());
  }

  /** Chamado pela Homebridge para cada acessório em cache. */
  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory as PlatformAccessory<CoffeeAccessoryContext>);
  }

  private async startup(): Promise<void> {
    if (!this.configured) {
      this.log.error('Falta o Client ID / Client Secret da Miele. Configure-os nas definições do plugin.');
      return;
    }
    if (!this.client.hasTokens()) {
      this.log.error('O plugin ainda não foi autorizado. Abra as definições do plugin e faça o login Miele.');
      return;
    }
    try {
      await this.discover();
    } catch (err) {
      if (err instanceof NotAuthorizedError) {
        this.log.error(err.message);
        return;
      }
      this.log.error(`Não foi possível obter os aparelhos Miele: ${errorMessage(err)}. Nova tentativa dentro de 60 s.`);
      this.retryTimer = setTimeout(() => void this.startup(), DISCOVERY_RETRY_MS);
      return;
    }
    this.startEvents();
    this.startScheduler();
  }

  private async discover(): Promise<void> {
    const devices = await this.client.getDevices();
    const coffee = Object.entries(devices).filter(([, d]) => d.ident?.type?.value_raw === COFFEE_SYSTEM_TYPE);

    if (coffee.length === 0) {
      const found = Object.entries(devices)
        .map(([id, d]) => `${id} (tipo ${d.ident?.type?.value_raw ?? '?'} ${d.ident?.type?.value_localized ?? ''})`.trim())
        .join(', ');
      this.log.warn(`Nenhuma máquina de café (tipo ${COFFEE_SYSTEM_TYPE}) na conta Miele. Aparelhos encontrados: ${found || 'nenhum'}.`);
    }

    const beverages = this.config.beverages ?? [];
    if (beverages.length === 0) {
      this.log.warn('Nenhuma bebida configurada. Use "Descobrir bebidas" nas definições do plugin para obter os programIds.');
    }

    const seen = new Set<string>();
    for (const [deviceId, device] of coffee) {
      const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:${deviceId}`);
      seen.add(uuid);
      const name = device.ident?.deviceName || device.ident?.type?.value_localized || 'Máquina de café';

      let accessory = this.cached.get(uuid);
      const isNew = !accessory;
      if (!accessory) {
        accessory = new this.api.platformAccessory<CoffeeAccessoryContext>(name, uuid);
      }
      accessory.context.deviceId = deviceId;
      accessory.context.name = name;

      const machineBeverages = beverages.filter((b) => isValidBeverage(b) && (!b.deviceId || b.deviceId === deviceId));
      const machine = new CoffeeMachineAccessory(
        this, accessory, machineBeverages, this.starter, this.config.exposePowerSwitch === true,
      );
      machine.updateFromDevice(device);
      this.machines.set(deviceId, machine);

      if (isNew) {
        this.log.info(`Nova máquina: ${name} (${deviceId}).`);
        this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      } else {
        this.api.updatePlatformAccessories([accessory]);
      }
    }

    // Só remove acessórios em cache depois de uma resposta válida da API.
    const stale = [...this.cached.entries()].filter(([uuid]) => !seen.has(uuid)).map(([, a]) => a);
    if (stale.length > 0) {
      this.log.info(`A remover ${stale.length} acessório(s) que já não existem na conta Miele.`);
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, stale);
    }
  }

  private applyDevices(devices: MieleDevices): void {
    for (const [deviceId, device] of Object.entries(devices)) {
      this.machines.get(deviceId)?.updateFromDevice(device);
    }
  }

  private startEvents(): void {
    if (this.machines.size === 0) {
      return;
    }
    this.eventStream = new MieleEventStream(this.client, {
      onDevices: (devices) => this.applyDevices(devices),
      onActions: () => {
        // As ações são sempre pedidas frescas antes de serem usadas.
      },
      onConnected: () => this.stopPolling(),
      onDisconnected: () => this.startPolling(),
    }, this.log);
    this.eventStream.start();
  }

  /** Polling lento enquanto o SSE estiver em baixo. */
  private startPolling(): void {
    if (this.pollTimer) {
      return;
    }
    this.log.debug(`SSE em baixo: polling a cada ${FALLBACK_POLL_MS / 1000} s.`);
    this.pollTimer = setInterval(() => {
      this.client.getDevices()
        .then((devices) => this.applyDevices(devices))
        .catch((err) => this.log.debug(`Polling falhou: ${errorMessage(err)}`));
    }, FALLBACK_POLL_MS);
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }
  }

  private startScheduler(): void {
    const schedules = this.config.schedules ?? [];
    if (schedules.length === 0) {
      return;
    }
    this.scheduler = new Scheduler(schedules, (s) => this.runSchedule(s), this.log);
    if (this.scheduler.size > 0) {
      this.log.info(`${this.scheduler.size} agendamento(s) interno(s) ativo(s), hora do sistema.`);
      this.scheduler.start();
    }
  }

  private runSchedule(schedule: ScheduleConfig): void {
    let machine: CoffeeMachineAccessory | undefined;
    if (schedule.deviceId) {
      machine = this.machines.get(schedule.deviceId);
    } else if (this.machines.size === 1) {
      machine = [...this.machines.values()][0];
    } else {
      this.log.error(`Agendamento ${schedule.time}: há várias máquinas; indique o deviceId.`);
      return;
    }
    if (!machine) {
      this.log.error(`Agendamento ${schedule.time}: máquina ${schedule.deviceId} não encontrada.`);
      return;
    }
    const beverage = machine.findBeverage(schedule.beverage);
    if (!beverage) {
      this.log.error(`Agendamento ${schedule.time}: bebida "${schedule.beverage}" não está configurada em ${machine.name}.`);
      return;
    }
    void machine.startBeverage(beverage, `agendamento ${schedule.time}`);
  }

  private shutdown(): void {
    this.eventStream?.stop();
    this.scheduler?.stop();
    this.stopPolling();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
    }
  }
}

function isValidBeverage(b: BeverageConfig): boolean {
  return Boolean(b && b.name && Number.isInteger(Number(b.programId)));
}
