import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, beforeEach } from 'vitest';
import { CollapsibleSection } from '@/components/CollapsibleSection';

const STORAGE_PREFIX = 'stellar-spend-advanced-options:';

describe('CollapsibleSection accessibility', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders the trigger with aria-expanded=false when closed by default', async () => {
    render(
      <CollapsibleSection id="fees" title="Fees">
        <p>Fee details</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Fees' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Fee details')).not.toBeInTheDocument();
  });

  it('starts expanded when defaultOpen is set', async () => {
    render(
      <CollapsibleSection id="open" title="Open" defaultOpen>
        <p>Visible body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Open' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Visible body')).toBeInTheDocument();
  });

  it('aria-controls points at the content region and the region is labelled by the heading', async () => {
    render(
      <CollapsibleSection id="ctrl" title="Controls" defaultOpen>
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Controls' });
    const controlledId = trigger.getAttribute('aria-controls');
    expect(controlledId).toBe('ctrl-content');

    const region = screen.getByRole('region', { name: 'Controls' });
    expect(region).toHaveAttribute('id', controlledId!);
    expect(region).toHaveAttribute('aria-labelledby', 'ctrl-heading');
  });

  it('removes the controlled region from the DOM when collapsed', async () => {
    render(
      <CollapsibleSection id="collapse" title="Collapse me" defaultOpen>
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Collapse me' });
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
  });

  it('toggles on click and persists the state per id', async () => {
    render(
      <CollapsibleSection id="persist" title="Persist">
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Persist' });
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(window.localStorage.getItem(`${STORAGE_PREFIX}persist`)).toBe('true');
  });

  it('restores a previously stored open state on mount', async () => {
    window.localStorage.setItem(`${STORAGE_PREFIX}restored`, 'true');
    render(
      <CollapsibleSection id="restored" title="Restored">
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Restored' });
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'true'));
  });

  it('Enter and Space on the trigger toggle the section', async () => {
    render(
      <CollapsibleSection id="keys" title="Keys">
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Keys' });
    trigger.focus();

    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(trigger, { key: ' ' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('is reachable and operable with the keyboard only', async () => {
    render(
      <CollapsibleSection id="tab" title="Tabbable">
        <p>Body</p>
      </CollapsibleSection>,
    );
    const trigger = await screen.findByRole('button', { name: 'Tabbable' });
    await userEvent.tab();
    expect(trigger).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
  });

  it('renders nothing until mounted, then the trigger is exposed', async () => {
    const { container } = render(
      <CollapsibleSection id="mount" title="Mounted">
        <p>Body</p>
      </CollapsibleSection>,
    );
    await screen.findByRole('button', { name: 'Mounted' });
    expect(container.querySelector('button')).not.toBeNull();
  });
});
