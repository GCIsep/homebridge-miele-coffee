import type { CharacteristicValue, PlatformAccessory, Service } from 'homebridge';
import type { MieleCoffeePlatform } from './platform.js';
import type { BeverageStarter } from './beverageStarter.js';
import { errorMessage } from './errors.js';
import { STATUS_OFF, SWITCH_RESET_MS } from './settings.js';
import type { BeverageConfig, MieleDevice } from './types.js';

export interface CoffeeAccessoryContext {
  deviceId: string;
  name: string;
}

const MOBILE_START_SUBTYPE = 'mobile-start';
const POWER_SUBTYPE = 'power';
const BEVERAGE_PREFIX = 'beverage-';

/** Serviços HomeKit de uma máquina de café: sensor MobileStart, interruptores de bebida, (opcional) ligar/desligar. */
export class CoffeeMachineAccessory {
  private readonly mobileStartService: Service;
  private readonly powerService?: Service;
  private readonly beverageServices = new Map<number, { service: Service; beverage: BeverageConfig }>();

  private mobileStart = false;
  private poweredOn = false;

  constructor(
    private readonly platform: MieleCoffeePlatform,
    readonly accessory: PlatformAccessory<CoffeeAccessoryContext>,
    beverages: BeverageConfig[],
    private readonly starter: BeverageStarter,
    exposePowerSwitch: boolean,
  ) {
    const { Service, Characteristic } = platform.api.hap;
    const name = accessory.context.name;

    accessory.getService(Service.AccessoryInformation)!
      .setCharacteristic(Characteristic.Manufacturer, 'Miele')
      .setCharacteristic(Characteristic.Model, 'Coffee System')
      .setCharacteristic(Characteristic.SerialNumber, accessory.context.deviceId);

    // Sensor "MobileStart ativo": contacto detetado = MobileStart ligado.
    this.mobileStartService = accessory.getServiceById(Service.ContactSensor, MOBILE_START_SUBTYPE)
      ?? accessory.addService(Service.ContactSensor, `${name} MobileStart`, MOBILE_START_SUBTYPE);
    this.setNames(this.mobileStartService, 'MobileStart');
    this.mobileStartService.getCharacteristic(Characteristic.ContactSensorState)
      .onGet(() => this.contactState());

    // Interruptores momentâneos, um por bebida.
    const wanted = new Set<string>();
    for (const beverage of beverages) {
      const subtype = `${BEVERAGE_PREFIX}${beverage.programId}`;
      if (wanted.has(subtype)) {
        platform.log.warn(`[${name}] Bebida duplicada (programId ${beverage.programId}) ignorada: ${beverage.name}`);
        continue;
      }
      wanted.add(subtype);
      const service = accessory.getServiceById(Service.Switch, subtype)
        ?? accessory.addService(Service.Switch, beverage.name, subtype);
      this.setNames(service, beverage.name);
      service.getCharacteristic(Characteristic.On)
        .onGet(() => false)
        .onSet((value) => this.onBeverageSet(beverage, service, value));
      this.beverageServices.set(beverage.programId, { service, beverage });
    }

    // Ligar/desligar (opcional).
    const existingPower = accessory.getServiceById(Service.Switch, POWER_SUBTYPE);
    if (exposePowerSwitch) {
      this.powerService = existingPower ?? accessory.addService(Service.Switch, `${name} Ligada`, POWER_SUBTYPE);
      this.setNames(this.powerService, 'Ligada');
      this.powerService.getCharacteristic(Characteristic.On)
        .onGet(() => this.poweredOn)
        .onSet((value) => this.onPowerSet(value));
    } else if (existingPower) {
      accessory.removeService(existingPower);
    }

    // Remover serviços de bebidas que já não estão na configuração.
    for (const service of [...accessory.services]) {
      if (service.UUID === Service.Switch.UUID && service.subtype?.startsWith(BEVERAGE_PREFIX) && !wanted.has(service.subtype)) {
        accessory.removeService(service);
      }
    }
  }

  get deviceId(): string {
    return this.accessory.context.deviceId;
  }

  get name(): string {
    return this.accessory.context.name;
  }

  /** Atualização vinda de GET /devices ou do SSE. */
  updateFromDevice(device: MieleDevice): void {
    const { Characteristic } = this.platform.api.hap;
    const state = device.state;
    if (!state) {
      return;
    }
    if (state.remoteEnable && typeof state.remoteEnable.mobileStart === 'boolean') {
      const changed = state.remoteEnable.mobileStart !== this.mobileStart;
      this.mobileStart = state.remoteEnable.mobileStart;
      if (changed) {
        this.platform.log.info(`[${this.name}] MobileStart ${this.mobileStart ? 'ativo' : 'desligado'}.`);
      }
      this.mobileStartService.updateCharacteristic(Characteristic.ContactSensorState, this.contactState());
    }
    const status = state.status?.value_raw;
    if (typeof status === 'number') {
      this.poweredOn = status !== STATUS_OFF;
      this.powerService?.updateCharacteristic(Characteristic.On, this.poweredOn);
    }
  }

  /** Inicia uma bebida (usado pelos agendamentos internos). */
  startBeverage(beverage: BeverageConfig, source: string): Promise<unknown> {
    return this.starter.start(this.deviceId, this.name, beverage, source);
  }

  findBeverage(name: string): BeverageConfig | undefined {
    const wanted = name.trim().toLowerCase();
    for (const { beverage } of this.beverageServices.values()) {
      if (beverage.name.trim().toLowerCase() === wanted) {
        return beverage;
      }
    }
    return undefined;
  }

  private contactState(): number {
    const { Characteristic } = this.platform.api.hap;
    return this.mobileStart
      ? Characteristic.ContactSensorState.CONTACT_DETECTED
      : Characteristic.ContactSensorState.CONTACT_NOT_DETECTED;
  }

  private onBeverageSet(beverage: BeverageConfig, service: Service, value: CharacteristicValue): void {
    if (!value) {
      return;
    }
    const { Characteristic } = this.platform.api.hap;
    // O interruptor volta sempre a off, aconteça o que acontecer ao pedido.
    setTimeout(() => service.updateCharacteristic(Characteristic.On, false), SWITCH_RESET_MS);
    // Não bloquear o HomeKit à espera da API; o resultado vai para o log.
    this.starter.start(this.deviceId, this.name, beverage, 'HomeKit').catch((err) => {
      this.platform.log.error(`[${this.name}] ${beverage.name}: erro inesperado: ${errorMessage(err)}`);
    });
  }

  private async onPowerSet(value: CharacteristicValue): Promise<void> {
    const { Characteristic, HapStatusError, HAPStatus } = this.platform.api.hap;
    const on = Boolean(value);
    const revert = () => setTimeout(() => this.powerService?.updateCharacteristic(Characteristic.On, this.poweredOn), 500);
    try {
      // Ações disponíveis agora (pedido fresco).
      const actions = await this.platform.client.getActions(this.deviceId);
      if (on && actions.powerOn !== true) {
        this.platform.log.warn(`[${this.name}] Ligar não está disponível agora (já ligada, ou sem permissão remota).`);
        revert();
        return;
      }
      if (!on && actions.powerOff !== true) {
        this.platform.log.warn(`[${this.name}] Desligar não está disponível agora.`);
        revert();
        return;
      }
      await this.platform.client.setAction(this.deviceId, on ? { powerOn: true } : { powerOff: true });
      this.platform.log.info(`[${this.name}] ${on ? 'A ligar' : 'A desligar'}.`);
      this.poweredOn = on;
    } catch (err) {
      this.platform.log.error(`[${this.name}] Erro ao ${on ? 'ligar' : 'desligar'}: ${errorMessage(err)} (não repetido)`);
      revert();
      throw new HapStatusError(HAPStatus.SERVICE_COMMUNICATION_FAILURE);
    }
  }

  private setNames(service: Service, name: string): void {
    const { Characteristic } = this.platform.api.hap;
    service.setCharacteristic(Characteristic.Name, name);
    if (!service.testCharacteristic(Characteristic.ConfiguredName)) {
      service.addOptionalCharacteristic(Characteristic.ConfiguredName);
      service.setCharacteristic(Characteristic.ConfiguredName, name);
    }
  }
}
