import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { AppProviders, useTheme } from '../AppProviders';

// ErrorBoundary imports `next-intl`, which is not a declared dependency in this
// repo, so it cannot be resolved in unit tests. Replace it with a pass-through.
vi.mock('@/components/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}));

function ThemeProbe() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      theme:{theme}
    </button>
  );
}

describe('AppProviders composition', () => {
  it('exposes ThemeProvider context to descendants', () => {
    render(
      <AppProviders>
        <ThemeProbe />
      </AppProviders>,
    );
    expect(screen.getByRole('button', { name: /theme:/ })).toBeInTheDocument();
  });

  it('useTheme throws when used outside AppProviders', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Orphan() {
      useTheme();
      return null;
    }
    expect(() => render(<Orphan />)).toThrow('useTheme must be used within ThemeProvider');
    spy.mockRestore();
  });

  it('a theme change does not re-render stable children passed through AppProviders', async () => {
    let childRenders = 0;
    function StableChild() {
      childRenders += 1;
      return <span>stable</span>;
    }

    // `children` is created once by the test and passed as a stable element,
    // so provider state updates must not re-run it (render containment).
    const stableElement = (
      <>
        <ThemeProbe />
        <StableChild />
      </>
    );
    render(<AppProviders>{stableElement}</AppProviders>);
    const rendersBefore = childRenders;

    await userEvent.click(screen.getByRole('button', { name: /theme:/ }));

    expect(childRenders).toBe(rendersBefore);
  });

  it('keeps sibling state local to its owner across theme updates', async () => {
    function Counter() {
      const [n, setN] = useState(0);
      return (
        <button type="button" onClick={() => setN((x) => x + 1)}>
          count:{n}
        </button>
      );
    }
    render(
      <AppProviders>
        <ThemeProbe />
        <Counter />
      </AppProviders>,
    );
    await userEvent.click(screen.getByRole('button', { name: /count:/ }));
    await userEvent.click(screen.getByRole('button', { name: /theme:/ }));
    expect(screen.getByRole('button', { name: 'count:1' })).toBeInTheDocument();
  });

  it('applies the theme to the document root when toggled', async () => {
    render(
      <AppProviders>
        <ThemeProbe />
      </AppProviders>,
    );
    const before = document.documentElement.getAttribute('data-theme');
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: /theme:/ }));
    });
    expect(document.documentElement.getAttribute('data-theme')).not.toBe(before);
  });
});
