import { useState } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WalletModal } from '../WalletModal';

function WalletLauncher() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Choose wallet</button>
      <WalletModal
        isOpen={open}
        isConnecting={false}
        connectingWallet={null}
        error={null}
        onClose={() => setOpen(false)}
        onConnect={vi.fn()}
      />
    </>
  );
}

afterEach(cleanup);

describe('Wallet dialog accessibility', () => {
  it('wraps focus in both directions and restores the opener on Escape', async () => {
    const user = userEvent.setup();
    render(<WalletLauncher />);
    const opener = screen.getByRole('button', { name: 'Choose wallet' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Connect Wallet' });
    const controls = within(dialog);
    const first = controls.getByRole('button', { name: 'Close wallet modal' });
    const last = controls.getByRole('link', { name: 'Install LOBSTR' });
    const wallet = controls.getByRole('button', { name: 'Connect with Freighter' });
    await waitFor(() => expect(wallet).toHaveFocus());

    // jsdom has no layout. Give the trap visible controls for its offsetParent check.
    for (const control of dialog.querySelectorAll('button, a')) {
      Object.defineProperty(control, 'offsetParent', { value: dialog });
    }
    await user.tab({ shift: true });
    expect(first).toHaveFocus();
    await user.tab({ shift: true });
    expect(last).toHaveFocus();
    await user.tab();
    expect(first).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });

  it('uses the visible heading as its modal label and passes axe in jsdom', async () => {
    const user = userEvent.setup();
    render(<WalletLauncher />);
    await user.click(screen.getByRole('button', { name: 'Choose wallet' }));
    const dialog = screen.getByRole('dialog', { name: 'Connect Wallet' });
    const heading = within(dialog).getByRole('heading', { name: 'Connect Wallet' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', heading.id);
    // Contrast requires a browser rendering engine.
    const { violations } = await axe.run(dialog, {
      rules: { 'color-contrast': { enabled: false } },
    });
    expect(violations).toEqual([]);
  });
});
