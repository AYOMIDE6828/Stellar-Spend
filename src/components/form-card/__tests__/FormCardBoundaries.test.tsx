import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeeMethodSelector } from '../FeeMethodSelector';
import { fetchQuote } from '../formCardServices';

// Use the real quote validator without loading server-side payment adapters.
vi.mock('@/lib/offramp', () => import('@/lib/offramp/utils/validation'));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Form card field and service responsibilities', () => {
  it('reports a fee choice but leaves selection and network effects to the parent', async () => {
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const user = userEvent.setup();
    const props = { gasFees: null, isLoading: false, onChange: vi.fn() };
    const { rerender } = render(<FeeMethodSelector {...props} feeMethod="USDC" />);
    const usdc = screen.getByRole('radio', { name: 'USDC fee method' });
    const xlm = screen.getByRole('radio', { name: 'XLM fee method' });

    await user.click(xlm);
    expect(props.onChange).toHaveBeenCalledWith('XLM');
    expect(usdc).toBeChecked();
    expect(xlm).not.toBeChecked();

    rerender(<FeeMethodSelector {...props} feeMethod="XLM" />);
    expect(xlm).toBeChecked();
    expect(usdc).not.toBeChecked();
    expect(props.onChange).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  const quote = {
    destinationAmount: '15000',
    rate: 1500,
    currency: 'NGN',
    bridgeFee: '0.10',
    payoutFee: '0.05',
    estimatedTime: 60,
  };

  it('requests a quote using the selected amount, currency and fee method', async () => {
    const request = vi.fn().mockResolvedValue(Response.json(quote));
    vi.stubGlobal('fetch', request);
    await expect(fetchQuote('10', 'NGN', 'XLM')).resolves.toEqual(quote);
    expect(request).toHaveBeenCalledWith(
      '/api/offramp/quote',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
      amount: '10',
      currency: 'NGN',
      feeMethod: 'XLM',
    });
  });

  it.each([{ rate: 0 }, { destinationAmount: '' }, { bridgeFee: '-1' }])(
    'rejects invalid quote data before it reaches the view (%o)',
    async (invalid) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ ...quote, ...invalid })));
      await expect(fetchQuote('10', 'NGN', 'USDC')).rejects.toThrow('Invalid quote received');
    },
  );

  it('preserves the API error when a quote request fails', async () => {
    const response = Response.json({ error: 'Rate unavailable' }, { status: 503 });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    await expect(fetchQuote('10', 'NGN', 'USDC')).rejects.toThrow('Rate unavailable');
  });
});
