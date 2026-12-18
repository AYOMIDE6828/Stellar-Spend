import { describe, expect, it, vi } from 'vitest';
import { DIContainer } from './container';

describe('service dependency wiring', () => {
  it('injects a repository override when the service is resolved', () => {
    const container = new DIContainer();
    const originalRepository = { find: vi.fn() };
    const mockRepository = { find: vi.fn() };

    container.registerSingleton('TransactionRepository', originalRepository);
    container.registerSingleton('TransactionService', () => ({
      repository: container.resolveSync('TransactionRepository'),
    }));
    container.registerOverride('TransactionRepository', mockRepository);

    const first = container.resolveSync<{ repository: typeof mockRepository }>('TransactionService');
    const second = container.resolveSync<{ repository: typeof mockRepository }>('TransactionService');

    expect(first.repository).toBe(mockRepository);
    expect(second).toBe(first);
  });

  it('replaces a previously resolved singleton when overridden', () => {
    const container = new DIContainer();
    const original = { quote: vi.fn() };
    const replacement = { quote: vi.fn() };
    container.registerSingleton('QuoteService', original);

    expect(container.resolveSync('QuoteService')).toBe(original);
    container.registerOverride('QuoteService', replacement);
    expect(container.resolveSync('QuoteService')).toBe(replacement);
  });

  it('keeps scoped services separate between requests', () => {
    const container = new DIContainer();
    const factory = vi.fn(() => ({ id: Symbol('request') }));
    container.registerScoped('RequestService', factory);

    const first = container.resolveSync('RequestService', 'request-a');
    expect(container.resolveSync('RequestService', 'request-a')).toBe(first);
    expect(container.resolveSync('RequestService', 'request-b')).not.toBe(first);
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
