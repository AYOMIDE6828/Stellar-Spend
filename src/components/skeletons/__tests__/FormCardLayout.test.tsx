import { render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { bpClasses } from '@/lib/breakpoints';
import { FormCardSkeleton } from '../SkeletonLayouts';

vi.mock('../SkeletonBase', () => ({
  SkeletonBase: ({ 'aria-label': label }: { 'aria-label': string }) => <span aria-label={label} />,
}));

it('keeps currency and bank placeholders stacked until the shared form breakpoint', () => {
  const { getByLabelText } = render(<FormCardSkeleton />);
  const grid = getByLabelText('Loading currency select…').closest('.grid');
  expect(grid).toHaveClass('grid-cols-1', bpClasses.gridTwoCols);
  expect(grid).toContainElement(getByLabelText('Loading bank select…'));
});
