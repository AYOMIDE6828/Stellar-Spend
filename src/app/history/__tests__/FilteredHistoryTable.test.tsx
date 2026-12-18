import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Transaction } from '@/lib/transaction-storage';
import { TransactionSearchService } from '@/lib/transactions/transaction-search';
import { HistoryTable } from '../components/HistoryTable';
import { applyFilters, DEFAULT_FILTERS, type Filters } from '../filters';

afterEach(cleanup);

function transaction(id: string, amount: string, status: Transaction['status']): Transaction {
  return {
    id,
    amount,
    status,
    timestamp: Date.UTC(2026, 0, 1),
    currency: 'NGN',
    userAddress: 'G',
    beneficiary: {
      institution: 'Example Bank',
      accountName: 'Sam',
      accountIdentifier: '1',
      currency: 'NGN',
    },
  };
}

const transactions = [
  transaction('rent-10', '10', 'completed'),
  transaction('rent-1', '1', 'pending'),
  transaction('rent-2', '2', 'completed'),
  transaction('food-3', '3', 'completed'),
];

it('keeps the correct note target when filtered rows change order', () => {
  const onSaveNote = vi.fn();
  const onToggleSort = vi.fn();
  const filters: Filters = {
    ...DEFAULT_FILTERS,
    search: 'RENT',
    status: 'completed',
    sortField: 'amount',
    sortDir: 'asc',
  };

  function table(state: Filters) {
    return (
      <HistoryTable
        rows={applyFilters(transactions, state, TransactionSearchService.search)}
        sortField={state.sortField}
        sortDir={state.sortDir}
        onToggleSort={onToggleSort}
        onSaveNote={onSaveNote}
        onFileClaim={vi.fn()}
      />
    );
  }

  const view = render(table(filters));
  const rows = () => screen.getAllByRole('row', { name: /Transaction on/ });
  expect(rows()).toHaveLength(2);
  expect(rows()[0]).toHaveTextContent('2 USDC');
  expect(rows()[1]).toHaveTextContent('10 USDC');

  fireEvent.click(screen.getByRole('columnheader', { name: /AMOUNT/ }));
  expect(onToggleSort).toHaveBeenCalledWith('amount');
  view.rerender(table({ ...filters, sortDir: 'desc' }));
  expect(screen.getByRole('columnheader', { name: /AMOUNT/ })).toHaveAttribute(
    'aria-sort',
    'descending',
  );
  const first = within(rows()[0]);
  expect(first.getByText('10 USDC')).toBeVisible();
  fireEvent.click(first.getByLabelText('Add note'));
  fireEvent.change(first.getByLabelText('Edit note'), { target: { value: 'January' } });
  fireEvent.click(first.getByLabelText('Save note'));
  expect(onSaveNote).toHaveBeenCalledWith('rent-10', 'January');
});
