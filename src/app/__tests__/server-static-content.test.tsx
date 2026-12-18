import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/dynamic', () => ({
  default: () => function DashboardStub() { return <section aria-label="Dashboard">Dashboard</section>; },
}));
vi.mock('@/components/Hero', () => ({
  default: () => <section aria-label="Hero"><h1>Stellar Spend</h1></section>,
}));
vi.mock('@/components/Features', () => ({
  default: () => <section aria-label="Features">Features</section>,
}));

import Page from '../page';

const source = (path: string) => readFileSync(join(process.cwd(), 'src/app', path), 'utf8');

describe('server-rendered landing shell', () => {
  it('keeps the page and root layout as server components', () => {
    for (const path of ['page.tsx', 'layout.tsx']) {
      expect(source(path)).not.toMatch(/^\s*['"]use client['"];?/);
    }
  });

  it('renders static content around the interactive dashboard in document order', () => {
    const { container } = render(<Page />);
    const main = container.querySelector('main#main-content');
    expect(main).not.toBeNull();
    expect(screen.getByRole('heading', { name: 'Stellar Spend' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Features' })).toBeInTheDocument();
    expect(main?.textContent).toBe('Stellar SpendDashboardFeatures');
  });

  it('preserves the skip link target in the page and layout', () => {
    expect(source('layout.tsx')).toContain('href="#main-content"');
    const { container } = render(<Page />);
    expect(container.querySelector('#main-content')).toBeInTheDocument();
  });
});
