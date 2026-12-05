import { describe, expect, it, vi } from 'vitest';
import { SseParser } from '../src/sseParser.js';
import { MieleEventStream } from '../src/eventStream.js';
import { makeLog } from './helpers.js';

describe('SseParser', () => {
  it('junta eventos partidos em vários pedaços e linhas CRLF', () => {
    const p = new SseParser();
    expect(p.feed('event: dev')).toEqual([]);
    expect(p.feed('ices\r\ndata: {"a":')).toEqual([]);
    expect(p.feed('1}\r')).toEqual([]);
    expect(p.feed('\n\r\n: keep-alive\n\nevent: ping\ndata: ping\n\n')).toEqual([
      { event: 'devices', data: '{"a":1}', id: undefined },
      { event: 'ping', data: 'ping', id: undefined },
    ]);
  });

  it('dados em várias linhas', () => {
    const p = new SseParser();
    expect(p.feed('data: a\ndata: b\n\n')).toEqual([{ event: 'message', data: 'a\nb', id: undefined }]);
  });
});

function streamResponse(chunks: string[], keepOpen = false): Response {
  const enc = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const c of chunks) {
        controller.enqueue(enc.encode(c));
      }
      if (!keepOpen) {
        controller.close();
      }
    },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
}

describe('MieleEventStream', () => {
  it('entrega eventos de aparelhos e volta a ligar depois de a ligação cair', async () => {
    const devicesPayload = { '000123': { state: { remoteEnable: { mobileStart: true } } } };
    const openEventStream = vi.fn()
      .mockResolvedValueOnce(streamResponse([`event: devices\ndata: ${JSON.stringify(devicesPayload)}\n\n`]))
      .mockRejectedValueOnce(new Error('HTTP 503'))
      .mockResolvedValue(streamResponse(['event: actions\ndata: {"000123":{"powerOn":true}}\n\n'], true));

    const handlers = {
      onDevices: vi.fn(),
      onActions: vi.fn(),
      onConnected: vi.fn(),
      onDisconnected: vi.fn(),
    };
    const sleeps: number[] = [];
    const stream = new MieleEventStream({ openEventStream }, handlers, makeLog(), {
      minBackoffMs: 100,
      maxBackoffMs: 1000,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    stream.start();
    await vi.waitFor(() => expect(handlers.onActions).toHaveBeenCalled());
    stream.stop();

    expect(handlers.onDevices).toHaveBeenCalledWith(devicesPayload);
    expect(handlers.onActions).toHaveBeenCalledWith({ '000123': { powerOn: true } });
    expect(openEventStream).toHaveBeenCalledTimes(3);
    expect(handlers.onDisconnected).toHaveBeenCalledTimes(2);
    // 1ª queda depois de ligar: espera mínima; falha a ligar: backoff duplica.
    expect(sleeps).toEqual([100, 200]);
  });

  it('aceita os nomes de evento IDENT/ACTION em maiúsculas', async () => {
    const openEventStream = vi.fn().mockResolvedValue(
      streamResponse(['event: IDENT\ndata: {"x":{}}\n\nevent: PING\n\n'], true),
    );
    const handlers = { onDevices: vi.fn(), onActions: vi.fn(), onConnected: vi.fn(), onDisconnected: vi.fn() };
    const stream = new MieleEventStream({ openEventStream }, handlers, makeLog());
    stream.start();
    await vi.waitFor(() => expect(handlers.onDevices).toHaveBeenCalledWith({ x: {} }));
    stream.stop();
  });

  it('religa se não chegarem dados dentro do timeout', async () => {
    const openEventStream = vi.fn().mockImplementation(async () => streamResponse([], true));
    const handlers = { onDevices: vi.fn(), onActions: vi.fn(), onConnected: vi.fn(), onDisconnected: vi.fn() };
    const stream = new MieleEventStream({ openEventStream }, handlers, makeLog(), {
      idleTimeoutMs: 20,
      sleep: async () => undefined,
    });
    stream.start();
    await vi.waitFor(() => expect(openEventStream.mock.calls.length).toBeGreaterThanOrEqual(2));
    stream.stop();
    expect(handlers.onDisconnected).toHaveBeenCalled();
  });
});
