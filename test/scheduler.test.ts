import { describe, expect, it, vi } from 'vitest';
import { Scheduler } from '../src/scheduler.js';
import { makeLog } from './helpers.js';

// 2026-12-07 é uma segunda-feira (dia 1).
const at = (day: number, h: number, m: number, s = 0) => new Date(2026, 11, day, h, m, s);

describe('Scheduler', () => {
  it('dispara uma vez no minuto certo, só nos dias indicados', () => {
    let now = at(7, 7, 29, 50);
    const trigger = vi.fn();
    const s = new Scheduler([{ time: '07:30', days: [1, 2, 3, 4, 5], beverage: 'Cappuccino' }], trigger, makeLog(), {
      now: () => now,
    });
    s.tick();
    expect(trigger).not.toHaveBeenCalled();
    now = at(7, 7, 30, 5);
    s.tick();
    now = at(7, 7, 30, 45);
    s.tick();
    expect(trigger).toHaveBeenCalledOnce();
    // Terça seguinte: dispara outra vez.
    now = at(8, 7, 30, 0);
    s.tick();
    expect(trigger).toHaveBeenCalledTimes(2);
    // Domingo: não.
    now = at(13, 7, 30, 0);
    s.tick();
    expect(trigger).toHaveBeenCalledTimes(2);
  });

  it('ignora agendamentos inválidos ou desativados', () => {
    const log = makeLog();
    const s = new Scheduler([
      { time: '25:00', beverage: 'x' },
      { time: '07:30', beverage: '' },
      { time: '07:30', beverage: 'x', enabled: false },
      { time: '7:05', beverage: 'x', days: [7] },
    ], vi.fn(), log);
    expect(s.size).toBe(1);
    expect(log.error).toHaveBeenCalledTimes(2);
  });

  it('dia 7 conta como domingo', () => {
    const trigger = vi.fn();
    const s = new Scheduler([{ time: '9:00', days: [7], beverage: 'x' }], trigger, makeLog(), {
      now: () => at(13, 9, 0),
    });
    s.tick();
    expect(trigger).toHaveBeenCalledOnce();
  });
});
