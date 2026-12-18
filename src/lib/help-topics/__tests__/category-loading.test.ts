import { expect, expectTypeOf, it, vi } from 'vitest';
import type { HelpTopic } from '../types';

const securityLoaded = vi.hoisted(() => vi.fn());

vi.mock('../topics/security', async (importOriginal) => {
  securityLoaded();
  return importOriginal<typeof import('../topics/security')>();
});

it('can load wallet help independently of security content and the full catalog', async () => {
  const { walletTopics } = await import('../topics/wallet');
  expectTypeOf(walletTopics).toMatchTypeOf<HelpTopic[]>();
  expect(securityLoaded).not.toHaveBeenCalled();
  expect(walletTopics.map(({ id }) => id)).toEqual(['wallet-connection', 'wallet-balance']);

  const { HELP_TOPICS } = await import('../index');
  expect(securityLoaded).toHaveBeenCalledOnce();
  expect(HELP_TOPICS.filter(({ category }) => category === 'wallet')).toEqual(walletTopics);
});
