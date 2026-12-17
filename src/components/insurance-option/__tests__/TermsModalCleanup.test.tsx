import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { TermsModal } from '../TermsModal';

// `@/lib/i18n` currently fails to resolve its `./messages` import in this
// checkout, so the translator is replaced with a deterministic lookup table.
const messages: Record<string, string> = {
  'insurance.terms_title': 'Insurance Terms',
  'insurance.coverage': 'Coverage',
  'insurance.premium': 'Premium',
  'common.close': 'Close',
};
vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ t: (key: string) => messages[key] ?? key }),
}));

// #1593 — Accessible terms modal: focus management, Escape handling,
// focus trapping and scroll-safe dialog semantics. Public props stay `onClose`.

// jsdom does not do layout, so `offsetParent` is always null and the modal's
// visibility filter would drop every focusable element. Report elements as
// rendered so the focus trap can be exercised.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get() {
      return this.isConnected ? document.body : null;
    },
  });
});

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

describe('TermsModal accessibility (#1593)', () => {
  it('renders as a labelled modal dialog', () => {
    render(<TermsModal onClose={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'insurance-terms-title');
  });

  it('moves focus to the close button on open', () => {
    render(<TermsModal onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Close terms' })).toHaveFocus();
  });

  it('closes on Escape and prevents the default action', () => {
    const onClose = vi.fn();
    render(<TermsModal onClose={onClose} />);
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  it('closes when the backdrop is clicked', () => {
    const onClose = vi.fn();
    const { container } = render(<TermsModal onClose={onClose} />);
    const backdrop = container.querySelector('[aria-hidden="true"].absolute') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes from both the header close button and the footer close button', () => {
    const onClose = vi.fn();
    render(<TermsModal onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close terms' }));
    fireEvent.click(screen.getByRole('button', { name: 'CLOSE' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('wraps focus forward from the last focusable element to the first', () => {
    render(<TermsModal onClose={() => {}} />);
    const buttons = screen.getAllByRole('button');
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    last.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(first).toHaveFocus();
  });

  it('wraps focus backward from the first focusable element to the last on Shift+Tab', () => {
    render(<TermsModal onClose={() => {}} />);
    const buttons = screen.getAllByRole('button');
    const last = buttons[buttons.length - 1];
    buttons[0].focus();
    const event = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(last).toHaveFocus();
  });

  it('ignores non-Tab, non-Escape keys', () => {
    const onClose = vi.fn();
    render(<TermsModal onClose={onClose} />);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('restores focus to the previously focused element on unmount', () => {
    const opener = document.createElement('button');
    opener.textContent = 'Open terms';
    document.body.appendChild(opener);
    opener.focus();

    const { unmount } = render(<TermsModal onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Close terms' })).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });

  it('keeps the dialog scrollable when content exceeds the viewport', () => {
    render(<TermsModal onClose={() => {}} />);
    expect(screen.getByRole('dialog').className).toContain('overflow-y-auto');
  });

  it('lists the three provider tiers with their descriptions', () => {
    render(<TermsModal onClose={() => {}} />);
    expect(screen.getByText('Standard')).toBeInTheDocument();
    expect(screen.getByText('Premium', { selector: 'span.text-white' })).toBeInTheDocument();
    expect(screen.getByText('Enterprise')).toBeInTheDocument();
    expect(screen.getByText(/Full coverage with dedicated support/)).toBeInTheDocument();
  });
});
