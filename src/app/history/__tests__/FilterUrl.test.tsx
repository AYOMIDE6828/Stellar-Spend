import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { HistoryFilters } from '../components/HistoryFilters';
import {
  activeFilterCount,
  DEFAULT_FILTERS,
  filtersFromSearchParams,
  filtersToSearchParams,
  type Filters,
} from '../filters';

afterEach(cleanup);

function renderFromQuery(query: string) {
  const filters = { ...DEFAULT_FILTERS, ...filtersFromSearchParams(new URLSearchParams(query)) };
  const onChange = vi.fn();
  const onClear = vi.fn();
  const view = render(
    <HistoryFilters
      filters={filters}
      filterCount={activeFilterCount(filters)}
      availableCurrencies={['NGN', 'USD']}
      savedViews={[]}
      onChange={onChange}
      onClear={onClear}
      onApplyPreset={vi.fn()}
      onApplySavedView={vi.fn()}
      onSaveCurrentView={vi.fn()}
      onDeleteSavedView={vi.fn()}
    />,
  );
  return { ...view, filters, onChange, onClear };
}

it('restores edited filter inputs from a shareable query without counting sort options', () => {
  const view = renderFromQuery('status=pending&sortField=amount&sortDir=asc');
  expect(screen.getByLabelText('1 active filter')).toBeVisible();
  const fields = [
    ['Search transactions', 'search', 'rent + fees & tax'],
    ['Filter by currency', 'currency', 'NGN'],
    ['Filter by tags', 'tags', 'home, bills'],
    ['Filter from date', 'dateFrom', '2026-01-01'],
    ['Filter to date', 'dateTo', '2026-01-31'],
    ['Minimum amount', 'amountMin', '0'],
    ['Maximum amount', 'amountMax', '99.5'],
  ] as const;
  for (const [label, key, value] of fields) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(view.onChange).toHaveBeenLastCalledWith(key, value);
  }

  const edited: Filters = { ...view.filters, ...Object.fromEntries(view.onChange.mock.calls) };
  const query = filtersToSearchParams(edited).toString();
  view.unmount();

  const restored = renderFromQuery(query);
  expect(restored.filters).toEqual(edited);
  expect(screen.getByLabelText('8 active filters')).toBeVisible();
  expect(screen.getByLabelText('Filter by status')).toHaveValue('pending');
  for (const [label, , value] of fields) {
    const input = screen.getByLabelText(label);
    expect(input).toHaveValue(input.getAttribute('type') === 'number' ? Number(value) : value);
  }
});

it('removes a default status from the URL while retaining the remaining search', () => {
  const view = renderFromQuery('search=rent&status=failed');
  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'all' } });
  expect(view.onChange).toHaveBeenCalledWith('status', 'all');
  const query = filtersToSearchParams({ ...view.filters, status: 'all' });
  expect(query.toString()).toBe('search=rent');
  view.unmount();

  const restored = renderFromQuery(query.toString());
  expect(screen.getByLabelText('Filter by status')).toHaveValue('all');
  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(restored.onClear).toHaveBeenCalledOnce();
});
