import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@/contexts/ThemeContext';
import SettingsPage from '../page';

vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key, language: 'en', setLanguage: vi.fn() }),
}));
vi.mock('@/hooks/useSyncSettings', () => ({ useSyncSettings: () => ({}) }));

const originalUrl = window.location.href;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', originalUrl);
  localStorage.removeItem('theme');
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.colorScheme = '';
});

function openSettings() {
  return render(<SettingsPage />, { wrapper: ThemeProvider });
}

it('restores the selected theme when reopening the appearance deep link', () => {
  window.history.replaceState(null, '', '/settings#appearance');
  localStorage.setItem('theme', 'light');
  const view = openSettings();
  const main = within(screen.getByRole('main'));
  expect(main.getByRole('heading', { level: 2 })).toHaveTextContent('settings.appearance');
  expect(main.getByText('Customize how the application looks')).toBeVisible();
  expect(document.documentElement).toHaveAttribute('data-theme', 'light');

  fireEvent.click(main.getByRole('button', { name: 'settings.dark' }));
  fireEvent.click(main.getByRole('button', { name: 'settings.save' }));
  expect(main.getByText('settings.saved')).toBeVisible();
  expect(localStorage.getItem('theme')).toBe('dark');

  view.unmount();
  document.documentElement.removeAttribute('data-theme');
  openSettings();
  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
});

it('replaces the active section while keeping one shared save action', () => {
  openSettings();
  const nav = within(screen.getByRole('navigation'));
  const main = within(screen.getByRole('main'));
  for (const section of ['appearance', 'preferences']) {
    fireEvent.click(nav.getByRole('button', { name: new RegExp(section) }));
    expect(window.location.hash).toBe('#' + section);
    expect(main.getByRole('heading', { level: 2 })).toHaveTextContent('settings.' + section);
    expect(main.getByRole('button', { name: 'settings.save' })).toBeVisible();
  }
  expect(main.queryByRole('button', { name: 'settings.dark' })).toBeNull();
  expect(main.getByRole('combobox', { name: 'settings.language' })).toHaveValue('en');
});
