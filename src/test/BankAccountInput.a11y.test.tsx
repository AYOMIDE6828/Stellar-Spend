import { render, screen, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';
import { BankAccountInput, BankField } from '@/components/BankAccountInput';

const LABELS: Record<string, string> = {
  'bank.field.account.label': 'Account number',
  'bank.field.routing.label': 'Routing number',
  'bank.field.iban.label': 'IBAN',
  'bank.field.account.placeholder': 'Enter account number',
  'bank.field.routing.placeholder': '9-digit routing number',
  'bank.field.iban.placeholder': 'GB29 NWBK 6016 1331 9268 19',
  'bank.mode.local': 'Local',
  'bank.mode.us': 'US (ABA)',
  'bank.mode.iban': 'IBAN',
};

vi.mock('@/lib/i18n', () => ({
  useTranslations: () => (key: string) => LABELS[key] ?? key,
}));

describe('BankField ARIA wiring', () => {
  it('links the label to the input via htmlFor/id', () => {
    render(<BankField type="account" value="" onChange={vi.fn()} />);
    const input = screen.getByLabelText('Account number');
    expect(input).toHaveAttribute('id', 'bank-field-account');
  });

  it('is not aria-invalid before the field is touched', () => {
    render(<BankField type="account" value="ab" onChange={vi.fn()} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('marks the input invalid and links it to the error message after blur', async () => {
    render(<BankField type="iban" value="ab" onChange={vi.fn()} />);
    const input = screen.getByRole('textbox');
    await userEvent.click(input);
    await userEvent.tab();

    const alert = screen.getByRole('alert');
    expect(alert).toHaveAttribute('id', 'bank-field-iban-error');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'bank-field-iban-error');
  });

  it('removes the error association once the value becomes valid', async () => {
    const { rerender } = render(<BankField type="iban" value="ab" onChange={vi.fn()} />);
    await userEvent.click(screen.getByRole('textbox'));
    await userEvent.tab();
    expect(screen.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');

    rerender(<BankField type="iban" value="GB29NWBK60161331926819" onChange={vi.fn()} />);
    fireEvent.blur(screen.getByRole('textbox'));

    const input = screen.getByRole('textbox');
    expect(input).toHaveAttribute('aria-invalid', 'false');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('marks the input as required', () => {
    render(<BankField type="iban" value="" onChange={vi.fn()} />);
    expect(screen.getByRole('textbox')).toBeRequired();
  });

  it('enforces the maximum length for each field type', () => {
    const { unmount } = render(<BankField type="routing" value="" onChange={vi.fn()} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '9');
    unmount();
    render(<BankField type="iban" value="" onChange={vi.fn()} />);
    expect(screen.getByRole('textbox')).toHaveAttribute('maxlength', '34');
  });
});

describe('BankAccountInput tablist accessibility', () => {
  const baseProps = {
    mode: 'local' as const,
    onModeChange: vi.fn(),
    accountNumber: '',
    onAccountNumberChange: vi.fn(),
  };

  it('connects each tab to the active tabpanel', () => {
    render(<BankAccountInput {...baseProps} mode="us" onRoutingNumberChange={vi.fn()} />);
    const tab = document.getElementById('bank-mode-tab-us');
    const panel = screen.getByRole('tabpanel');
    expect(tab).toHaveAttribute('aria-selected', 'true');
    expect(tab).toHaveAttribute('aria-controls', 'bank-mode-panel-us');
    expect(panel).toHaveAttribute('id', 'bank-mode-panel-us');
    expect(panel).toHaveAttribute('aria-labelledby', 'bank-mode-tab-us');
  });

  it('only the selected tab is in the tab order', () => {
    render(<BankAccountInput {...baseProps} mode="iban" onIbanChange={vi.fn()} />);
    expect(document.getElementById('bank-mode-tab-iban')).toHaveAttribute('tabindex', '0');
    expect(document.getElementById('bank-mode-tab-local')).toHaveAttribute('tabindex', '-1');
    expect(document.getElementById('bank-mode-tab-us')).toHaveAttribute('tabindex', '-1');
  });

  it('ArrowRight moves to the next mode and focuses its tab', () => {
    const onModeChange = vi.fn();
    render(<BankAccountInput {...baseProps} onModeChange={onModeChange} />);
    const local = document.getElementById('bank-mode-tab-local')!;
    local.focus();
    fireEvent.keyDown(local, { key: 'ArrowRight' });
    expect(onModeChange).toHaveBeenCalledWith('us');
    expect(document.activeElement).toBe(document.getElementById('bank-mode-tab-us'));
  });

  it('ArrowLeft from the first tab wraps to the last mode', () => {
    const onModeChange = vi.fn();
    render(<BankAccountInput {...baseProps} onModeChange={onModeChange} />);
    const local = document.getElementById('bank-mode-tab-local')!;
    fireEvent.keyDown(local, { key: 'ArrowLeft' });
    expect(onModeChange).toHaveBeenCalledWith('iban');
  });

  it('Home and End jump to the first and last modes', () => {
    const onModeChange = vi.fn();
    render(<BankAccountInput {...baseProps} mode="us" onModeChange={onModeChange} />);
    const us = document.getElementById('bank-mode-tab-us')!;
    fireEvent.keyDown(us, { key: 'End' });
    expect(onModeChange).toHaveBeenLastCalledWith('iban');
    fireEvent.keyDown(us, { key: 'Home' });
    expect(onModeChange).toHaveBeenLastCalledWith('local');
  });

  it('disables every tab when disabled', () => {
    render(<BankAccountInput {...baseProps} disabled />);
    for (const id of ['local', 'us', 'iban']) {
      expect(document.getElementById(`bank-mode-tab-${id}`)).toBeDisabled();
    }
  });
});
