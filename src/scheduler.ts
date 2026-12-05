import type { Log, ScheduleConfig } from './types.js';

interface ParsedSchedule {
  index: number;
  config: ScheduleConfig;
  hour: number;
  minute: number;
  days: Set<number>;
}

export interface SchedulerOptions {
  now?: () => Date;
  /** Intervalo de verificação. Tem de ser bem menor que 1 minuto. */
  tickMs?: number;
}

/**
 * Agendamentos internos simples ("HH:MM" + dias da semana), no fuso horário do sistema.
 * Cada agendamento dispara no máximo uma vez por dia.
 * A forma preferida continua a ser uma automação HomeKit sobre o interruptor da bebida.
 */
export class Scheduler {
  private readonly schedules: ParsedSchedule[] = [];
  private readonly lastFired = new Map<number, string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly now: () => Date;
  private readonly tickMs: number;

  constructor(
    configs: ScheduleConfig[],
    private readonly trigger: (schedule: ScheduleConfig) => void,
    private readonly log: Log,
    opts: SchedulerOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.tickMs = opts.tickMs ?? 15_000;
    configs.forEach((config, index) => {
      if (config.enabled === false) {
        return;
      }
      const parsed = parseSchedule(config, index);
      if (typeof parsed === 'string') {
        this.log.error(`Agendamento #${index + 1} ignorado: ${parsed}`);
      } else {
        this.schedules.push(parsed);
      }
    });
  }

  get size(): number {
    return this.schedules.length;
  }

  start(): void {
    if (this.timer || this.schedules.length === 0) {
      return;
    }
    // Verificar já no arranque: se a Homebridge reiniciar às 07:30:20, o café das 07:30 ainda sai.
    this.tick();
    this.timer = setInterval(() => this.tick(), this.tickMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  tick(): void {
    const date = this.now();
    const today = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    for (const s of this.schedules) {
      if (date.getHours() !== s.hour || date.getMinutes() !== s.minute || !s.days.has(date.getDay())) {
        continue;
      }
      if (this.lastFired.get(s.index) === today) {
        continue;
      }
      this.lastFired.set(s.index, today);
      this.log.info(`Agendamento ${s.config.time} → "${s.config.beverage}".`);
      try {
        this.trigger(s.config);
      } catch (err) {
        this.log.error(`Erro no agendamento ${s.config.time}: ${String(err)}`);
      }
    }
  }
}

function parseSchedule(config: ScheduleConfig, index: number): ParsedSchedule | string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(config.time ?? '').trim());
  if (!m) {
    return `hora "${config.time}" inválida (use HH:MM).`;
  }
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) {
    return `hora "${config.time}" inválida.`;
  }
  if (!config.beverage) {
    return 'falta o nome da bebida.';
  }
  const rawDays = config.days && config.days.length > 0 ? config.days : [0, 1, 2, 3, 4, 5, 6];
  const days = new Set<number>();
  for (const d of rawDays) {
    const n = Number(d);
    if (!Number.isInteger(n) || n < 0 || n > 7) {
      return `dia "${d}" inválido (0 = domingo … 6 = sábado).`;
    }
    days.add(n === 7 ? 0 : n);
  }
  return { index, config, hour, minute, days };
}
