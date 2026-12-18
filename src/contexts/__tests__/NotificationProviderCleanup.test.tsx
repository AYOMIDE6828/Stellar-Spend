import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import {
  NotificationProvider,
  notificationReducer,
  initialNotificationState,
  useNotification,
  useNotificationEvents,
  useToast,
  type NotificationEvent,
  type NotificationState,
} from '../NotificationProvider';

// #1594 — Notification state cleanup: reducer separated from presentation,
// memoised context value, narrow hooks keep working.

const STORAGE_KEY = 'stellar_spend_notification_center';

function makeEvent(overrides: Partial<NotificationEvent> = {}): NotificationEvent {
  return {
    id: 'evt-1',
    type: 'transaction_update',
    title: 'Sent',
    description: 'Payment sent',
    read: false,
    createdAt: 1_000,
    ...overrides,
  };
}

function wrapper({ children }: { children: ReactNode }) {
  return <NotificationProvider userAddress="GTEST">{children}</NotificationProvider>;
}

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

describe('notificationReducer (#1594)', () => {
  it('starts in a loading, empty state', () => {
    expect(initialNotificationState).toEqual({
      events: [],
      unreadCount: 0,
      loading: true,
      error: null,
    });
  });

  it('LOAD_SUCCESS sorts newest-first and counts unread events', () => {
    const next = notificationReducer(initialNotificationState, {
      type: 'LOAD_SUCCESS',
      events: [
        makeEvent({ id: 'old', createdAt: 1, read: false }),
        makeEvent({ id: 'new', createdAt: 9, read: true }),
      ],
    });
    expect(next.events.map((e) => e.id)).toEqual(['new', 'old']);
    expect(next.unreadCount).toBe(1);
    expect(next.loading).toBe(false);
  });

  it('LOAD_START clears a previous error', () => {
    const errored: NotificationState = { ...initialNotificationState, loading: false, error: 'boom' };
    const next = notificationReducer(errored, { type: 'LOAD_START' });
    expect(next.loading).toBe(true);
    expect(next.error).toBeNull();
  });

  it('LOAD_ERROR records the message and stops loading', () => {
    const next = notificationReducer(initialNotificationState, {
      type: 'LOAD_ERROR',
      error: 'nope',
    });
    expect(next.loading).toBe(false);
    expect(next.error).toBe('nope');
  });

  it('ADD_EVENT replaces an existing event with the same id instead of duplicating it', () => {
    const base = notificationReducer(initialNotificationState, {
      type: 'LOAD_SUCCESS',
      events: [makeEvent({ id: 'a', title: 'First' })],
    });
    const next = notificationReducer(base, {
      type: 'ADD_EVENT',
      event: makeEvent({ id: 'a', title: 'Updated' }),
    });
    expect(next.events).toHaveLength(1);
    expect(next.events[0].title).toBe('Updated');
  });

  it('MARK_AS_READ, MARK_ALL_AS_READ, REMOVE_EVENT and CLEAR_ALL keep unreadCount in sync', () => {
    let s = notificationReducer(initialNotificationState, {
      type: 'LOAD_SUCCESS',
      events: [makeEvent({ id: 'a', createdAt: 2 }), makeEvent({ id: 'b', createdAt: 1 })],
    });
    expect(s.unreadCount).toBe(2);

    s = notificationReducer(s, { type: 'MARK_AS_READ', eventId: 'a' });
    expect(s.unreadCount).toBe(1);

    s = notificationReducer(s, { type: 'MARK_ALL_AS_READ' });
    expect(s.unreadCount).toBe(0);

    s = notificationReducer(s, { type: 'REMOVE_EVENT', eventId: 'a' });
    expect(s.events.map((e) => e.id)).toEqual(['b']);

    s = notificationReducer(s, { type: 'CLEAR_ALL' });
    expect(s.events).toEqual([]);
    expect(s.unreadCount).toBe(0);
  });

  it('caps the stored list at 100 events', () => {
    const many = Array.from({ length: 150 }, (_, i) => makeEvent({ id: `e${i}`, createdAt: i }));
    const next = notificationReducer(initialNotificationState, {
      type: 'LOAD_SUCCESS',
      events: many,
    });
    expect(next.events).toHaveLength(100);
    expect(next.events[0].id).toBe('e149');
  });

  it('returns the same state object for an unknown action', () => {
    const state = initialNotificationState;
    // @ts-expect-error — exercising the default branch with an unknown action type
    expect(notificationReducer(state, { type: 'UNKNOWN' })).toBe(state);
  });
});

describe('NotificationProvider context (#1594)', () => {
  it('throws a descriptive error when used outside the provider', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderHook(() => useNotification())).toThrow(
      'useNotification must be used within NotificationProvider',
    );
    spy.mockRestore();
  });

  it('shows a toast and removes it when dismissed', () => {
    const { result } = renderHook(() => useToast(), { wrapper });
    act(() => result.current.showToast('Copied!', 'success'));
    expect(result.current.toasts).toHaveLength(1);
    const id = result.current.toasts[0].id;
    act(() => result.current.removeToast(id));
    expect(result.current.toasts).toHaveLength(0);
  });

  it('auto-dismisses toasts after 5 seconds', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useToast(), { wrapper });
    act(() => result.current.showToast('Hi'));
    expect(result.current.toasts).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(result.current.toasts).toHaveLength(0);
    vi.useRealTimers();
  });

  it('persists events to localStorage under the notification-center key', () => {
    const { result } = renderHook(() => useNotificationEvents(), { wrapper });
    act(() => result.current.addEvent(makeEvent({ id: 'persist-me' })));
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    expect(stored.map((e: NotificationEvent) => e.id)).toContain('persist-me');
  });

  it('reloads persisted events for the same user on remount', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([makeEvent({ id: 'saved' })]));
    const { result } = renderHook(() => useNotificationEvents(), { wrapper });
    expect(result.current.events.map((e) => e.id)).toEqual(['saved']);
    expect(result.current.loading).toBe(false);
  });

  it('keeps the notification center empty and idle when no user is connected', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([makeEvent({ id: 'hidden' })]));
    const { result } = renderHook(() => useNotificationEvents(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NotificationProvider userAddress={null}>{children}</NotificationProvider>
      ),
    });
    expect(result.current.events).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it('formats the unread badge as 99+ above 99 unread events', () => {
    const { result } = renderHook(() => useNotificationEvents(), { wrapper });
    act(() => {
      for (let i = 0; i < 100; i++) {
        result.current.addEvent(makeEvent({ id: `u${i}`, createdAt: i }));
      }
    });
    expect(result.current.unreadCount).toBe(100);
    expect(result.current.unreadBadgeText).toBe('99+');
  });

  it('adds a tier-change event with the upgrade description', () => {
    const { result } = renderHook(() => useNotificationEvents(), { wrapper });
    act(() => result.current.addTierChangeEvent('premium', 'default'));
    const tier = result.current.events.find((e) => e.type === 'tier_change');
    expect(tier?.description).toBe('Your tier has been upgraded from default to premium');
    expect(tier?.link?.href).toBe('/account/tier');
  });

  it('keeps the context value referentially stable across unrelated toast updates', () => {
    const seen: unknown[] = [];
    const { result } = renderHook(
      () => {
        const ctx = useNotification();
        seen.push({ markAsRead: ctx.markAsRead, clearAll: ctx.clearAll });
        return ctx;
      },
      { wrapper },
    );
    act(() => result.current.showToast('ping'));
    const first = seen[0] as { markAsRead: unknown; clearAll: unknown };
    const last = seen[seen.length - 1] as { markAsRead: unknown; clearAll: unknown };
    expect(last.markAsRead).toBe(first.markAsRead);
    expect(last.clearAll).toBe(first.clearAll);
  });
});
