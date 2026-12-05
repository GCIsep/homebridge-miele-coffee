import { SseParser, type SseEvent } from './sseParser.js';
import { errorMessage, NotAuthorizedError } from './errors.js';
import type { MieleClient } from './mieleClient.js';
import type { Log, MieleActions, MieleDevices } from './types.js';

export interface EventStreamHandlers {
  onDevices(devices: MieleDevices): void;
  onActions(actions: Record<string, MieleActions>): void;
  onConnected(): void;
  onDisconnected(error?: unknown): void;
}

export interface EventStreamOptions {
  /** Sem dados (nem PING) durante este tempo → ligação considerada morta. A Miele envia PING a cada 20 s. */
  idleTimeoutMs?: number;
  minBackoffMs?: number;
  maxBackoffMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** Subscrição SSE a /devices/all/events, com reconexão automática e backoff exponencial. */
export class MieleEventStream {
  private stopController = new AbortController();
  private running = false;
  private readonly idleTimeoutMs: number;
  private readonly minBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(
    private readonly client: Pick<MieleClient, 'openEventStream'>,
    private readonly handlers: EventStreamHandlers,
    private readonly log: Log,
    opts: EventStreamOptions = {},
  ) {
    this.idleTimeoutMs = opts.idleTimeoutMs ?? 60_000;
    this.minBackoffMs = opts.minBackoffMs ?? 5_000;
    this.maxBackoffMs = opts.maxBackoffMs ?? 5 * 60_000;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.stopController = new AbortController();
    void this.loop();
  }

  stop(): void {
    this.running = false;
    this.stopController.abort();
  }

  private async loop(): Promise<void> {
    let backoff = this.minBackoffMs;
    while (this.running) {
      let connected = false;
      try {
        await this.connectOnce(() => {
          connected = true;
          backoff = this.minBackoffMs;
        });
        if (this.running) {
          this.log.warn('Ligação de eventos Miele (SSE) terminou; a religar.');
          this.handlers.onDisconnected();
        }
      } catch (err) {
        if (!this.running) {
          break;
        }
        if (err instanceof NotAuthorizedError) {
          this.log.error(err.message);
        } else {
          this.log.warn(`Erro na ligação de eventos Miele (SSE): ${errorMessage(err)}`);
        }
        this.handlers.onDisconnected(err);
      }
      if (!this.running) {
        break;
      }
      if (!connected) {
        backoff = Math.min(backoff * 2, this.maxBackoffMs);
      }
      this.log.debug(`A religar o SSE dentro de ${Math.round(backoff / 1000)} s.`);
      try {
        await this.sleep(backoff, this.stopController.signal);
      } catch {
        break; // parado durante a espera
      }
    }
  }

  private async connectOnce(onOpen: () => void): Promise<void> {
    const controller = new AbortController();
    const onStop = () => controller.abort();
    this.stopController.signal.addEventListener('abort', onStop, { once: true });

    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    const armIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      idleTimer = setTimeout(() => controller.abort(new Error('SSE sem dados (timeout)')), this.idleTimeoutMs);
    };

    try {
      armIdle();
      const res = await this.client.openEventStream(controller.signal);
      if (!res.body) {
        throw new Error('Resposta SSE sem corpo.');
      }
      onOpen();
      this.log.debug('Ligado aos eventos Miele (SSE).');
      this.handlers.onConnected();

      const parser = new SseParser();
      const decoder = new TextDecoder();
      const reader = res.body.getReader();
      // Garantir que a leitura termina ao abortar (timeout ou stop), mesmo que o fetch não feche o corpo.
      const cancelReader = () => {
        reader.cancel().catch(() => undefined);
      };
      controller.signal.addEventListener('abort', cancelReader, { once: true });
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          armIdle();
          for (const event of parser.feed(decoder.decode(value, { stream: true }))) {
            this.dispatch(event);
          }
        }
      } finally {
        controller.signal.removeEventListener('abort', cancelReader);
        reader.releaseLock();
      }
      if (controller.signal.aborted) {
        throw controller.signal.reason ?? new Error('SSE abortado');
      }
    } catch (err) {
      if (controller.signal.aborted && controller.signal.reason instanceof Error && this.running) {
        throw controller.signal.reason;
      }
      throw err;
    } finally {
      if (idleTimer) {
        clearTimeout(idleTimer);
      }
      this.stopController.signal.removeEventListener('abort', onStop);
      controller.abort();
    }
  }

  private dispatch(event: SseEvent): void {
    const name = event.event.toLowerCase();
    if (name === 'ping' || !event.data) {
      return;
    }
    let data: unknown;
    try {
      data = JSON.parse(event.data);
    } catch {
      this.log.debug(`Evento SSE "${event.event}" com dados não-JSON ignorado.`);
      return;
    }
    if (!data || typeof data !== 'object') {
      return;
    }
    // Os nomes dos eventos variam entre documentação e implementação ("devices"/"IDENT", "actions"/"ACTION").
    if (name === 'devices' || name === 'device' || name === 'ident') {
      this.handlers.onDevices(data as MieleDevices);
    } else if (name === 'actions' || name === 'action') {
      this.handlers.onActions(data as Record<string, MieleActions>);
    } else {
      this.log.debug(`Evento SSE desconhecido "${event.event}" ignorado.`);
    }
  }
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
