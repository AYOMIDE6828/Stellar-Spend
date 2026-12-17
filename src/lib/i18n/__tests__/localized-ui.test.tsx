import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { EligibilityState } from '@/components/insurance-claim/EligibilityState';
import { formatCurrencyAmount, formatDate } from '../format';
import { I18n } from '../i18n';
import { LanguageSelector } from '../LanguageSelector';
import { en, loadLocale } from '../locales';
import { I18nProvider } from '../provider';

vi.mock('@/lib/i18n', () => import('../provider'));

it.each(new I18n().getSupportedLanguages())(
  '%s provides every English key before fallback',
  async (language) => {
    const bundle = await loadLocale(language);
    for (const [section, messages] of Object.entries(en)) {
      for (const key of Object.keys(messages)) {
        expect(bundle).toHaveProperty(`${section}.${key}`, expect.stringMatching(/\S/));
      }
    }
  },
);

it('translates both visible and announced eligibility text when the user switches languages', async () => {
  const previous = localStorage.getItem('stellar_language');
  localStorage.setItem('stellar_language', 'en');
  try {
    render(
      <I18nProvider>
        <LanguageSelector />
        <EligibilityState isChecking isEligible={null} onCancel={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByRole('status', { name: 'Checking eligibility...' })).toBeVisible();
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'es' } });
    const status = await screen.findByRole('status', { name: 'Verificando elegibilidad...' });
    expect(status).toHaveTextContent('Verificando elegibilidad...');
  } finally {
    if (previous === null) localStorage.removeItem('stellar_language');
    else localStorage.setItem('stellar_language', previous);
  }
});

it.each([
  ['en', 'en-US'],
  ['fr', 'fr-FR'],
  ['ar', 'ar-SA'],
] as const)('formats money and UTC timestamps for %s', (language, locale) => {
  const instant = Date.UTC(2025, 0, 2, 17, 5);
  const dateOptions = {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  } as const;
  expect(formatDate(instant, language, { timeZone: 'UTC' })).toBe(
    new Intl.DateTimeFormat(locale, dateOptions).format(instant),
  );
  expect(formatCurrencyAmount(1234.567, 'EUR', language)).toBe(
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(1234.567),
  );
  expect(formatCurrencyAmount(1234.5, 'USDC', language)).toBe(
    `${new Intl.NumberFormat(locale).format(1234.5)} USDC`,
  );
});
