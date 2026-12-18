/**
 * #1594 — Notification center state cleanup
 *
 * Acceptance criteria covered:
 *  - Context value is memoized: re-rendering the provider with unchanged
 *    inputs does not hand consumers a new value object.
 *  - Unrelated consumers do not rerender: a toast-only consumer is not
 *    re-rendered when the notification-center event list changes.
 *  - Event store operations are exposed through the public hooks.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import {
  NotificationProvider,
  useNotification,
  useToast,
  useNotificationEvents,
  type NotificationEvent,
  type NotificationContextValue,
} from '@/contexts/NotificationProvider';

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const sampleEvent = (
  id: string,
  overrides: Partial<NotificationEvent> = {},
): NotificationEvent => ({
  id,
  type: 'transaction_update',
  title: `Event ${id}`,
  description: 'desc',
  read: false,
  createdAt: 1_700_000_000_000,
  ...overrides,
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('NotificationProvider — context value memoization', () => {
  it('passes the same context value object across re-renders with unchanged state', () => {
    const seen: NotificationContextValue[] = [];

    function Capture() {
      seen.push(useNotification());
      return null;
    }

    const element = (
      <NotificationProvider>
        <Capture />
      </NotificationProvider>
    );

    const { rerender } = render(element);
    // Re-render the provider with identical props/children; no state changed.
    rerender(element);

    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen[seen.length - 1]).toBe(seen[seen.length - 2]);
  });
});

describe('NotificationProvider — unrelated consumers', () => {
  it('does not rerender a toast-only consumer when a notification event is added', () => {
    let toastRenders = 0;
    let addEventRef: ((e: NotificationEvent) => void) | null = null;

    function ToastOnly() {
      toastRenders += 1;
      useToast();
      return null;
    }

    function EventsDriver() {
      const { addEvent } = useNotificationEvents();
      const ref = useRef(addEvent);
      ref.current = addEvent;
      addEventRef = (e) => ref.current(e);
      return null;
    }

    render(
      <NotificationProvider>
        <ToastOnly />
        <EventsDriver />
      </NotificationProvider>,
    );

    const rendersBeforeUpdate = toastRenders;
    act(() => {
      addEventRef?.(sampleEvent('unrelated-1'));
    });

    expect(toastRenders).toBe(rendersBeforeUpdate);
  });
});

describe('NotificationProvider — event store through public hooks', () => {
  function renderEventsHarness(userAddress: string | null = 'GTEST') {
    let api: ReturnType<typeof useNotificationEvents> | null = null;

    function Harness() {
      api = useNotificationEvents();
      return null;
    }

    const wrapper = ({ children }: { children: ReactNode }) => (
      <NotificationProvider userAddress={userAddress}>{children}</NotificationProvider>
    );

    render(<Harness />, { wrapper });
    return {
      get api() {
        if (!api) throw new Error('harness not mounted');
        return api;
      },
    };
  }

  it('tracks unread count and marks a single event as read', () => {
    const h = renderEventsHarness();

    act(() => {
      h.api.addEvent(sampleEvent('a'));
      h.api.addEvent(sampleEvent('b'));
    });
    expect(h.api.unreadCount).toBe(2);

    act(() => h.api.markAsRead('a'));
    expect(h.api.unreadCount).toBe(1);
    expect(h.api.events.find((e) => e.id === 'a')?.read).toBe(true);
  });

  it('marks all events as read', () => {
    const h = renderEventsHarness();

    act(() => {
      h.api.addEvent(sampleEvent('a'));
      h.api.addEvent(sampleEvent('b'));
    });
    act(() => h.api.markAllAsRead());

    expect(h.api.unreadCount).toBe(0);
    expect(h.api.events.every((e) => e.read)).toBe(true);
  });

  it('removes a single event and clears all events', () => {
    const h = renderEventsHarness();

    act(() => {
      h.api.addEvent(sampleEvent('a'));
      h.api.addEvent(sampleEvent('b'));
    });
    act(() => h.api.removeEvent('a'));
    expect(h.api.events.map((e) => e.id)).toEqual(['b']);

    act(() => h.api.clearAll());
    expect(h.api.events).toEqual([]);
    expect(h.api.unreadCount).toBe(0);
  });

  it('exposes a badge text that caps at 99+', () => {
    const h = renderEventsHarness();

    act(() => {
      for (let i = 0; i < 100; i += 1) {
        h.api.addEvent(sampleEvent(`bulk-${i}`));
      }
    });

    expect(h.api.unreadCount).toBe(100);
    expect(h.api.unreadBadgeText).toBe('99+');
  });

  it('adds a tier change event with a link and previous tier metadata', () => {
    const h = renderEventsHarness();

    act(() => h.api.addTierChangeEvent('gold', 'silver'));

    const [tierEvent] = h.api.events;
    expect(tierEvent.type).toBe('tier_change');
    expect(tierEvent.description).toContain('silver');
    expect(tierEvent.description).toContain('gold');
    expect(tierEvent.link?.href).toBe('/account/tier');
    expect(tierEvent.metadata).toMatchObject({ tier: 'gold', previousTier: 'silver' });
  });
});
