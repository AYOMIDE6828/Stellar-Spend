/**
 * #1598 — Unify skeleton and loading states (AsyncBoundary / ListLoadingState)
 *
 * Kept separate from the skeleton-layout tests: `AsyncBoundary.tsx` currently
 * re-exports ListLoadingState, ListEmptyState and ListErrorState twice, which
 * makes the module fail to load until the duplicate export is removed.
 */

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { AsyncBoundary, ListLoadingState } from '@/components/AsyncBoundary';

describe('AsyncBoundary loading slot', () => {
  it('renders the shared loading fallback and hides children while loading', () => {
    render(
      <AsyncBoundary
        isLoading
        isEmpty={false}
        loadingContent={<div role="status" aria-label="Loading transactions" />}
      >
        <p>Real content</p>
      </AsyncBoundary>,
    );

    expect(screen.getByRole('status', { name: 'Loading transactions' })).toBeInTheDocument();
    expect(screen.queryByText('Real content')).not.toBeInTheDocument();
  });

  it('renders children once loading has finished', () => {
    render(
      <AsyncBoundary isLoading={false} isEmpty={false} loadingContent={<div>Loading</div>}>
        <p>Real content</p>
      </AsyncBoundary>,
    );

    expect(screen.getByText('Real content')).toBeInTheDocument();
    expect(screen.queryByText('Loading')).not.toBeInTheDocument();
  });
});

describe('ListLoadingState', () => {
  it('renders five decorative placeholder rows by default', () => {
    const { container } = render(<ListLoadingState />);
    const rows = container.querySelectorAll('.skeleton');
    expect(rows).toHaveLength(5);
    rows.forEach((row) => expect(row).toHaveAttribute('aria-hidden', 'true'));
  });

  it('honours a custom row count', () => {
    const { container } = render(<ListLoadingState rows={2} />);
    expect(container.querySelectorAll('.skeleton')).toHaveLength(2);
  });
});
