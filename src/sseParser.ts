export interface SseEvent {
  event: string;
  data: string;
  id?: string;
}

/**
 * Parser incremental de Server-Sent Events (formato text/event-stream).
 * Recebe pedaços de texto em qualquer ponto de corte e devolve os eventos completos.
 */
export class SseParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  private lastId: string | undefined;

  feed(chunk: string): SseEvent[] {
    this.buffer += chunk;
    const events: SseEvent[] = [];
    for (;;) {
      const match = /\r\n|\n|\r/.exec(this.buffer);
      if (!match) {
        break;
      }
      // Um "\r" no fim pode ser o início de "\r\n" que ainda não chegou.
      if (match[0] === '\r' && match.index === this.buffer.length - 1) {
        break;
      }
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const event = this.processLine(line);
      if (event) {
        events.push(event);
      }
    }
    return events;
  }

  private processLine(line: string): SseEvent | null {
    if (line === '') {
      if (this.dataLines.length === 0 && !this.eventName) {
        return null;
      }
      const event: SseEvent = {
        event: this.eventName || 'message',
        data: this.dataLines.join('\n'),
        id: this.lastId,
      };
      this.eventName = '';
      this.dataLines = [];
      return event;
    }
    if (line.startsWith(':')) {
      return null; // comentário / keep-alive
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    switch (field) {
      case 'event':
        this.eventName = value;
        break;
      case 'data':
        this.dataLines.push(value);
        break;
      case 'id':
        this.lastId = value;
        break;
      default:
        break; // "retry" e campos desconhecidos são ignorados
    }
    return null;
  }
}
