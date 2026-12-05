import { describe, expect, it, vi } from 'vitest';
import { BeverageStarter } from '../src/beverageStarter.js';
import { MieleApiError, NotAuthorizedError } from '../src/errors.js';
import { makeLog } from './helpers.js';

const cappuccino = { name: 'Cappuccino', programId: 24 };

function fakeClient(mobileStart: boolean | undefined) {
  return {
    getDeviceState: vi.fn(async () => ({ remoteEnable: { mobileStart } })),
    startProgram: vi.fn(async () => undefined),
  };
}

describe('BeverageStarter', () => {
  it('não inicia a bebida com MobileStart desligado', async () => {
    const client = fakeClient(false);
    const log = makeLog();
    const outcome = await new BeverageStarter(client, log).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('mobileStartOff');
    expect(client.getDeviceState).toHaveBeenCalledOnce();
    expect(client.startProgram).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });

  it('não inicia a bebida quando o estado não indica MobileStart', async () => {
    const client = fakeClient(undefined);
    const outcome = await new BeverageStarter(client, makeLog()).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('mobileStartOff');
    expect(client.startProgram).not.toHaveBeenCalled();
  });

  it('inicia a bebida uma vez com MobileStart ativo', async () => {
    const client = fakeClient(true);
    const outcome = await new BeverageStarter(client, makeLog()).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('started');
    expect(client.startProgram).toHaveBeenCalledExactlyOnceWith('dev1', 24);
  });

  it('não repete quando a máquina recusa (uso manual)', async () => {
    const client = fakeClient(true);
    client.startProgram.mockRejectedValueOnce(new MieleApiError(400, '{"message":"device in use"}', 'PUT /programs'));
    const log = makeLog();
    const outcome = await new BeverageStarter(client, log).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('refused');
    expect(client.startProgram).toHaveBeenCalledOnce();
    expect(log.lines.some((l) => l.level === 'error' && l.msg.includes('device in use'))).toBe(true);
  });

  it('não repete com token expirado (401) no pedido de início', async () => {
    const client = fakeClient(true);
    client.startProgram.mockRejectedValueOnce(new MieleApiError(401, '', 'PUT /programs'));
    const outcome = await new BeverageStarter(client, makeLog()).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('notAuthorized');
    expect(client.startProgram).toHaveBeenCalledOnce();
  });

  it('não inicia se a leitura do estado falhar', async () => {
    const client = fakeClient(true);
    client.getDeviceState.mockRejectedValueOnce(new NotAuthorizedError());
    const outcome = await new BeverageStarter(client, makeLog()).start('dev1', 'CM6360', cappuccino, 'teste');
    expect(outcome).toBe('notAuthorized');
    expect(client.startProgram).not.toHaveBeenCalled();
  });

  it('ignora pedidos simultâneos para a mesma máquina', async () => {
    const client = fakeClient(true);
    const starter = new BeverageStarter(client, makeLog());
    const [a, b] = await Promise.all([
      starter.start('dev1', 'CM6360', cappuccino, 'a'),
      starter.start('dev1', 'CM6360', cappuccino, 'b'),
    ]);
    expect([a, b].sort()).toEqual(['busy', 'started']);
    expect(client.startProgram).toHaveBeenCalledOnce();
  });

  it('aplica o período de espera depois de uma bebida', async () => {
    let now = 1_000_000;
    const client = fakeClient(true);
    const starter = new BeverageStarter(client, makeLog(), { cooldownMs: 60_000, now: () => now });
    expect(await starter.start('dev1', 'M', cappuccino, 'a')).toBe('started');
    now += 30_000;
    expect(await starter.start('dev1', 'M', cappuccino, 'b')).toBe('cooldown');
    now += 31_000;
    expect(await starter.start('dev1', 'M', cappuccino, 'c')).toBe('started');
    expect(client.startProgram).toHaveBeenCalledTimes(2);
  });

  it('erro de rede no início: não repete e bloqueia novos pedidos durante a espera', async () => {
    const now = 1_000_000;
    const client = fakeClient(true);
    client.startProgram.mockRejectedValueOnce(new TypeError('fetch failed'));
    const starter = new BeverageStarter(client, makeLog(), { now: () => now });
    expect(await starter.start('dev1', 'M', cappuccino, 'a')).toBe('error');
    expect(await starter.start('dev1', 'M', cappuccino, 'b')).toBe('cooldown');
    expect(client.startProgram).toHaveBeenCalledOnce();
  });

  it('recusa (4xx) não bloqueia uma nova tentativa manual', async () => {
    const client = fakeClient(true);
    client.startProgram.mockRejectedValueOnce(new MieleApiError(409, 'busy', 'PUT /programs'));
    const starter = new BeverageStarter(client, makeLog());
    expect(await starter.start('dev1', 'M', cappuccino, 'a')).toBe('refused');
    expect(await starter.start('dev1', 'M', cappuccino, 'b')).toBe('started');
  });
});
