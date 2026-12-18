import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ThemeProvider, useTheme } from '../ThemeContext';

function Probe() {
  const { theme, isSystem } = useTheme();
  return <span data-testid="probe">{`${theme}|${isSystem ? 'system' : 'manual'}`}</span>;
}

function mockMatchMedia({
  dark = false,
  highContrast = false,
}: {
  dark?: boolean;
  highContrast?: boolean;
}) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches:
      (query.includes('prefers-color-scheme: dark') && dark) ||
      (query.includes('prefers-contrast: more') && highContrast),
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

describe('ThemeProvider first paint and persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
    mockMatchMedia({});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('applies a stored theme to <html> on mount, before any user interaction', () => {
    window.localStorage.setItem('theme', 'light');
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(screen.getByTestId('probe')).toHaveTextContent('light|manual');
  });

  it('follows the OS dark preference when nothing is stored', () => {
    mockMatchMedia({ dark: true });
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByTestId('probe')).toHaveTextContent('dark|system');
  });

  it('prefers high-contrast when the OS requests more contrast', () => {
    mockMatchMedia({ dark: true, highContrast: true });
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(document.documentElement.getAttribute('data-theme')).toBe('high-contrast');
  });

  it('ignores an invalid stored value and falls back to system mode', () => {
    window.localStorage.setItem('theme', 'purple');
    mockMatchMedia({ dark: false });
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('light|system');
  });

  it('persists an explicit choice and clears it when returning to system', async () => {
    function Controls() {
      const { setTheme, useSystemTheme } = useTheme();
      return (
        <>
          <button type="button" onClick={() => setTheme('high-contrast')}>
            hc
          </button>
          <button type="button" onClick={() => useSystemTheme()}>
            system
          </button>
        </>
      );
    }
    render(
      <ThemeProvider>
        <Controls />
        <Probe />
      </ThemeProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'hc' }));
    expect(window.localStorage.getItem('theme')).toBe('high-contrast');
    expect(document.documentElement.getAttribute('data-theme')).toBe('high-contrast');

    await userEvent.click(screen.getByRole('button', { name: 'system' }));
    expect(window.localStorage.getItem('theme')).toBeNull();
    expect(screen.getByTestId('probe')).toHaveTextContent('|system');
  });

  it('cycles dark → light → high-contrast with toggleTheme', async () => {
    function Toggle() {
      const { toggleTheme } = useTheme();
      return (
        <button type="button" onClick={toggleTheme}>
          toggle
        </button>
      );
    }
    window.localStorage.setItem('theme', 'dark');
    render(
      <ThemeProvider>
        <Toggle />
        <Probe />
      </ThemeProvider>,
    );
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('light|manual');
    await act(async () => {
      await userEvent.click(screen.getByRole('button', { name: 'toggle' }));
    });
    expect(screen.getByTestId('probe')).toHaveTextContent('high-contrast|manual');
  });
});

// ---------------------------------------------------------------------------
// WCAG AA contrast of the design tokens in globals.css
// ---------------------------------------------------------------------------

function parseBlock(css: string, selector: string): Record<string, string> {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`selector ${selector} not found`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  const body = css.slice(open + 1, close);
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
    vars[m[1]] = m[2];
  }
  return vars;
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('theme token contrast (WCAG AA)', () => {
  const css = readFileSync(path.resolve(__dirname, '../../app/globals.css'), 'utf8');

  for (const theme of ['dark', 'light', 'high-contrast'] as const) {
    it(`${theme}: primary text on background meets 4.5:1`, () => {
      const v = parseBlock(css, `[data-theme='${theme}']`);
      expect(contrast(v.text, v.bg)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${theme}: subtle text on panel meets 4.5:1`, () => {
      const v = parseBlock(css, `[data-theme='${theme}']`);
      expect(contrast(v['text-subtle'], v.panel)).toBeGreaterThanOrEqual(4.5);
    });

    it(`${theme}: accent on background meets 4.5:1`, () => {
      const v = parseBlock(css, `[data-theme='${theme}']`);
      expect(contrast(v.accent, v.bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
});
