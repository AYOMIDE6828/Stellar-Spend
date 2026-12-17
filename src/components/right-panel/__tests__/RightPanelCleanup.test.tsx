import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BreakdownRow } from '../BreakdownRow';
import { HeroPanel } from '../HeroPanel';
import { formatFiat, formatRate, formatNetworkFee, getCurrencySymbol } from '../types';
import type { RightPanelProps } from '../types';
import { formatFiatAmount, getCurrencySymbol as sharedGetCurrencySymbol } from '@/lib/format';

// #1595 — Right panel cleanup: one formatting source, compatible public API.

const baseProps: RightPanelProps & { liveRate: number | null; flash: boolean } = {
  isConnected: true,
  isConnecting: false,
  amount: '',
  quote: null,
  isLoadingQuote: false,
  currency: 'NGN',
  onConnect: () => {},
  liveRate: null,
  flash: false,
};

describe('right-panel formatting helpers (#1595)', () => {
  it('single formatting source: formatFiat delegates to the shared currency formatter', () => {
    expect(formatFiat(1500, 'NGN')).toBe(formatFiatAmount(1500, 'NGN'));
  });

  it('getCurrencySymbol is re-exported from the shared format module', () => {
    expect(getCurrencySymbol('NGN')).toBe(sharedGetCurrencySymbol('NGN'));
  });

  it('formatRate returns an em dash for a missing or zero rate', () => {
    expect(formatRate(0, 'NGN')).toBe('—');
  });

  it('formatRate appends the USDC unit to a non-zero rate', () => {
    const out = formatRate(1600, 'NGN');
    expect(out.endsWith(' / USDC')).toBe(true);
    expect(out).toContain(formatFiat(1600, 'NGN'));
  });

  it('formatNetworkFee returns an em dash when there is no quote', () => {
    expect(formatNetworkFee(null)).toBe('—');
  });

  it('formatNetworkFee reports the fixed 2.50 USDC fee when a quote exists', () => {
    expect(
      formatNetworkFee({ destinationAmount: '100', rate: 1600, currency: 'NGN' }),
    ).toBe('2.50 USDC');
  });
});

describe('BreakdownRow (#1595)', () => {
  it('renders label and value and exposes them as a labelled group', () => {
    render(<BreakdownRow label="Fee" value="2.50 USDC" />);
    expect(screen.getByText('Fee')).toBeInTheDocument();
    expect(screen.getByText('2.50 USDC')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Fee: 2.50 USDC' })).toBeInTheDocument();
  });

  it('applies the muted colour token when muted is set', () => {
    render(<BreakdownRow label="Total" value="10" muted />);
    expect(screen.getByText('Total').className).toContain('text-[#777777]');
    expect(screen.getByText('10').className).toContain('text-[#777777]');
  });

  it('uses the default colour tokens when not muted', () => {
    render(<BreakdownRow label="Total" value="10" />);
    expect(screen.getByText('Total').className).toContain('text-[#aaaaaa]');
    expect(screen.getByText('10').className).toContain('text-white');
  });
});

describe('HeroPanel (#1595)', () => {
  it('shows the wallet-required state with a connect button when disconnected', () => {
    const onConnect = vi.fn();
    render(<HeroPanel {...baseProps} isConnected={false} onConnect={onConnect} />);
    expect(screen.getByText('WALLET REQUIRED')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Connect wallet to preview payout' }));
    expect(onConnect).toHaveBeenCalledTimes(1);
  });

  it('marks the region busy while a quote is loading', () => {
    render(<HeroPanel {...baseProps} isLoadingQuote amount="10" />);
    expect(screen.getByRole('region', { name: 'Payout summary' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.getByText('CALCULATING')).toBeInTheDocument();
  });

  it('prefers the live rate over the quoted rate for the estimated payout', () => {
    render(
      <HeroPanel
        {...baseProps}
        amount="10"
        liveRate={2}
        quote={{ destinationAmount: '999', rate: 1, currency: 'NGN' }}
      />,
    );
    expect(screen.getByText('ESTIMATED PAYOUT')).toBeInTheDocument();
    expect(screen.queryByText(/999/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(formatFiat('20.00', 'NGN'));
  });

  it('asks for an amount when connected with no amount entered', () => {
    render(<HeroPanel {...baseProps} amount="" />);
    expect(screen.getByText('READY TO PAYOUT')).toBeInTheDocument();
    expect(screen.getByText('Enter amount')).toBeInTheDocument();
  });
});
