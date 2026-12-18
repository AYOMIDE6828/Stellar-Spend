/**
 * #1598 — Standardize Suspense fallbacks (shared skeleton layouts)
 *
 * Kept separate: `src/components/ui/Skeleton.tsx` currently contains a stray
 * corrupted line at the end of the file, so modules that load it fail to
 * parse until that line is removed.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  FormCardSkeleton,
  TransactionTableSkeleton,
  QuoteDisplaySkeleton,
  WalletConnectionSkeleton,
  AnalyticsDashboardSkeleton,
  BankAccountInputSkeleton,
} from '@/components/skeletons';

describe('shared skeleton layouts as Suspense fallbacks', () => {
  const layouts = {
    FormCardSkeleton,
    TransactionTableSkeleton,
    QuoteDisplaySkeleton,
    WalletConnectionSkeleton,
    AnalyticsDashboardSkeleton,
    BankAccountInputSkeleton,
  } as const;

  it.each(Object.entries(layouts))('%s exposes a busy status region', (_name, Layout) => {
    render(<Layout />);
    const statuses = screen.getAllByRole('status');
    expect(statuses.length).toBeGreaterThan(0);
    statuses.forEach((region) => {
      expect(region).toHaveAttribute('aria-busy', 'true');
      expect(region).toHaveAttribute('aria-label');
    });
  });
});
