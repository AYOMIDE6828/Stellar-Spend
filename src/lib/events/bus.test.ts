import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import { eventBus } from './bus';
import { setupEventHandlers } from './handlers';
import { logger } from '../logger';
import type { EventType } from './types';

const mockedLogger = vi.mocked(logger);

describe('eventBus (#1633)', () => {
  beforeEach(() => {
    eventBus.removeAllListeners();
    vi.clearAllMocks();
  });

  describe('payload delivery', () => {
    it('passes type, data and a generated id to each handler', async () => {
      const handler = vi.fn();
      eventBus.on<{ id: string; amount: number }>('transaction.created', handler);

      await eventBus.emit('transaction.created', { id: 'tx-1', amount: 42 });

      expect(handler).toHaveBeenCalledTimes(1);
      const event = handler.mock.calls[0][0];
      expect(event.type).toBe('transaction.created');
      expect(event.data).toEqual({ id: 'tx-1', amount: 42 });
      expect(event.id).toMatch(/^transaction\.created-\d+-[0-9a-f]{12}$/);
    });

    it('generates a distinct id for each emitted event', async () => {
      const ids: string[] = [];
      eventBus.on('payout.initiated', (event) => {
        ids.push(event.id);
      });

      await eventBus.emit('payout.initiated', { orderId: 'a' });
      await eventBus.emit('payout.initiated', { orderId: 'b' });

      expect(ids).toHaveLength(2);
      expect(ids[0]).not.toBe(ids[1]);
    });

    it('only invokes handlers registered for the emitted type', async () => {
      const created = vi.fn();
      const completed = vi.fn();
      eventBus.on('transaction.created', created);
      eventBus.on('transaction.completed', completed);

      await eventBus.emit('transaction.created', { id: 'tx-2' });

      expect(created).toHaveBeenCalledTimes(1);
      expect(completed).not.toHaveBeenCalled();
    });

    it('resolves without error when no handlers are registered', async () => {
      await expect(eventBus.emit('bridge.completed', { txHash: '0xabc' })).resolves.toBeUndefined();
    });

    it('delivers the payload to setupEventHandlers consumers without throwing', async () => {
      setupEventHandlers();

      await expect(
        eventBus.emit('transaction.failed', { id: 'tx-3', reason: 'insufficient funds' }),
      ).resolves.toBeUndefined();

      expect(mockedLogger.error).toHaveBeenCalledWith('Transaction failed', {
        transactionId: 'tx-3',
        reason: 'insufficient funds',
      });
    });
  });

  describe('handler failure isolation', () => {
    it('does not let a synchronously throwing handler block the others', async () => {
      const healthy = vi.fn();
      eventBus.on('payout.failed', () => {
        throw new Error('boom');
      });
      eventBus.on('payout.failed', healthy);

      await eventBus.emit('payout.failed', { orderId: 'o-1', reason: 'x' });

      expect(healthy).toHaveBeenCalledTimes(1);
    });

    it('does not let an async rejecting handler block the others', async () => {
      const healthy = vi.fn();
      eventBus.on('payout.failed', async () => {
        throw new Error('async boom');
      });
      eventBus.on('payout.failed', healthy);

      await eventBus.emit('payout.failed', { orderId: 'o-2', reason: 'x' });

      expect(healthy).toHaveBeenCalledTimes(1);
    });

    it('resolves emit even when every handler fails', async () => {
      eventBus.on('error.occurred', () => {
        throw new Error('a');
      });
      eventBus.on('error.occurred', async () => {
        throw new Error('b');
      });

      await expect(
        eventBus.emit('error.occurred', { message: 'm', context: {} }),
      ).resolves.toBeUndefined();
    });

    it('logs each handler failure with the event id', async () => {
      const failure = new Error('logged');
      eventBus.on('bridge.initiated', () => {
        throw failure;
      });

      await eventBus.emit('bridge.initiated', { txHash: '0x1' });

      expect(mockedLogger.error).toHaveBeenCalledWith(
        'EventBus: Handler error for bridge.initiated',
        expect.objectContaining({ error: failure, eventId: expect.any(String) }),
      );
    });

    it('waits for asynchronous handlers before resolving', async () => {
      vi.useFakeTimers();
      const order: string[] = [];
      eventBus.on('transaction.completed', async () => {
        await new Promise((r) => setTimeout(r, 5));
        order.push('slow');
      });

      const emitPromise = eventBus.emit('transaction.completed', { id: 'tx-4' });
      await vi.runAllTimersAsync();
      await emitPromise;
      order.push('after-emit');

      expect(order).toEqual(['slow', 'after-emit']);
      vi.useRealTimers();
    });
  });

  describe('listener management', () => {
    it('off removes only the given handler', async () => {
      const keep = vi.fn();
      const remove = vi.fn();
      eventBus.on('transaction.created', keep);
      eventBus.on('transaction.created', remove);

      eventBus.off('transaction.created', remove);
      await eventBus.emit('transaction.created', { id: 'tx-5' });

      expect(keep).toHaveBeenCalledTimes(1);
      expect(remove).not.toHaveBeenCalled();
      expect(eventBus.listenerCount('transaction.created')).toBe(1);
    });

    it('off is a no-op for an unknown type or handler', () => {
      expect(() => eventBus.off('bridge.completed', vi.fn())).not.toThrow();
      expect(eventBus.listenerCount('bridge.completed')).toBe(0);
    });

    it('once invokes the handler a single time', async () => {
      const handler = vi.fn();
      eventBus.once('payout.completed', handler);

      await eventBus.emit('payout.completed', { orderId: 'a' });
      await eventBus.emit('payout.completed', { orderId: 'b' });

      expect(handler).toHaveBeenCalledTimes(1);
      expect(eventBus.listenerCount('payout.completed')).toBe(0);
    });

    it('removeAllListeners with a type clears only that type', () => {
      eventBus.on('transaction.created', vi.fn());
      eventBus.on('transaction.failed', vi.fn());

      eventBus.removeAllListeners('transaction.created');

      expect(eventBus.listenerCount('transaction.created')).toBe(0);
      expect(eventBus.listenerCount('transaction.failed')).toBe(1);
    });

    it('removeAllListeners without a type clears every type', () => {
      eventBus.on('transaction.created', vi.fn());
      eventBus.on('transaction.failed', vi.fn());

      eventBus.removeAllListeners();

      expect(eventBus.listenerCount('transaction.created')).toBe(0);
      expect(eventBus.listenerCount('transaction.failed')).toBe(0);
    });

    it('listenerCount is zero for a type with no registrations', () => {
      expect(eventBus.listenerCount('error.occurred' as EventType)).toBe(0);
    });

    it('logs a warning once the max listener threshold is reached', () => {
      for (let i = 0; i < 10; i++) {
        eventBus.on('payout.initiated', vi.fn());
      }
      expect(mockedLogger.warn).not.toHaveBeenCalled();

      eventBus.on('payout.initiated', vi.fn());

      expect(mockedLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining('Max listeners (10) reached for event type: payout.initiated'),
      );
    });
  });

  describe('retry (not yet implemented)', () => {
    it.todo('retries a failing handler before giving up');
    it.todo('stops retrying after the configured attempt limit');
    it.todo('does not retry a handler that succeeds on the first attempt');
  });
});
