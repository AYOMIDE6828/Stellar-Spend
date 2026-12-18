import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Button } from '../Button';
import { Input } from '../Input';

const root = path.resolve(__dirname, '../../../..');

describe('shared primitive Storybook states (#1614)', () => {
  it('documents disabled and loading button states that users can distinguish', () => {
    const stories = readFileSync(path.join(root, 'src/components/ui/Button.stories.tsx'), 'utf8');
    expect(stories).toMatch(/export const Disabled\b/);
    expect(stories).toMatch(/export const Loading\b/);

    const { rerender } = render(<Button disabled>Pay</Button>);
    expect(screen.getByRole('button', { name: 'Pay' })).toBeDisabled();

    rerender(<Button isLoading ariaLabel="Pay">Pay</Button>);
    const loading = screen.getByRole('button', { name: 'Pay' });
    expect(loading).toBeDisabled();
    expect(loading).toHaveAttribute('aria-busy', 'true');
  });

  it('documents disabled and error input states with accessible markup', () => {
    const stories = readFileSync(path.join(root, 'src/components/ui/Input.stories.tsx'), 'utf8');
    expect(stories).toMatch(/export const Disabled\b/);
    expect(stories).toMatch(/export const Error\b/);

    const { rerender } = render(<Input aria-label="Email" disabled />);
    expect(screen.getByRole('textbox', { name: 'Email' })).toBeDisabled();

    rerender(<Input aria-label="Email" variant="error" describedBy="email-error" />);
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', 'email-error');
  });

  it('loads the Storybook accessibility addon', () => {
    const config = readFileSync(path.join(root, '.storybook/main.ts'), 'utf8');
    expect(config).toContain("'@storybook/addon-a11y'");
  });
});
