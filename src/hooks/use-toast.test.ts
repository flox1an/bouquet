/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ToastActionElement, ToastProps } from '@/components/ui/toast';

type ToastControls = {
  id: string;
  dismiss: () => void;
  update: (
    props: ToastProps & { id: string; title?: ReactNode; description?: ReactNode; action?: ToastActionElement }
  ) => void;
};

type ToastModule = typeof import('./use-toast');

// Module-level toast state must be isolated between integration tests.
async function loadToastModule(): Promise<ToastModule> {
  vi.resetModules();
  return import('./use-toast');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('toast reducer', () => {
  it('keeps only the newest toast', async () => {
    const { reducer } = await loadToastModule();
    const first = { id: '1', title: 'first', open: true };
    const second = { id: '2', title: 'second', open: true };

    const added = reducer({ toasts: [] }, { type: 'ADD_TOAST', toast: first });
    expect(added.toasts).toEqual([first]);
    const replaced = reducer(added, { type: 'ADD_TOAST', toast: second });
    expect(replaced.toasts).toEqual([second]);
  });

  it('updates only the matching toast and leaves others untouched', async () => {
    const { reducer } = await loadToastModule();
    const state = {
      toasts: [
        { id: '1', title: 'one', open: true },
        { id: '2', title: 'two', open: true },
      ],
    };

    const updated = reducer(state, { type: 'UPDATE_TOAST', toast: { id: '2', title: 'changed' } });
    expect(updated.toasts).toEqual([
      { id: '1', title: 'one', open: true },
      { id: '2', title: 'changed', open: true },
    ]);
  });

  it('closes a specific toast or all toasts on dismiss', async () => {
    vi.useFakeTimers();
    const { reducer } = await loadToastModule();
    const state = {
      toasts: [
        { id: '1', open: true },
        { id: '2', open: true },
      ],
    };

    const one = reducer(state, { type: 'DISMISS_TOAST', toastId: '1' });
    expect(one.toasts.map(t => [t.id, t.open])).toEqual([
      ['1', false],
      ['2', true],
    ]);

    const all = reducer(state, { type: 'DISMISS_TOAST' });
    expect(all.toasts.map(t => [t.id, t.open])).toEqual([
      ['1', false],
      ['2', false],
    ]);
  });

  it('removes one toast or clears all on remove', async () => {
    const { reducer } = await loadToastModule();
    const state = {
      toasts: [
        { id: '1', open: true },
        { id: '2', open: true },
      ],
    };

    expect(reducer(state, { type: 'REMOVE_TOAST', toastId: '1' }).toasts).toEqual([{ id: '2', open: true }]);
    expect(reducer(state, { type: 'REMOVE_TOAST' }).toasts).toEqual([]);
  });
});

describe('toast dispatch', () => {
  it('adds, updates, dismisses and removes a toast through the public API', async () => {
    vi.useFakeTimers();
    const { toast, useToast } = await loadToastModule();

    const { result, unmount } = renderHook(() => useToast());
    act(() => {
      toast({ title: 'hello' });
    });
    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0]).toMatchObject({ title: 'hello', open: true });

    act(() => {
      result.current.toasts[0].onOpenChange?.(false);
    });
    expect(result.current.toasts[0].open).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1_000_000);
    });
    expect(result.current.toasts).toHaveLength(0);
    unmount();
  });

  it('returns update and dismiss controls that target the created toast', async () => {
    vi.useFakeTimers();
    const { toast, useToast } = await loadToastModule();

    const { result } = renderHook(() => useToast());
    let controls: ToastControls | undefined;
    act(() => {
      controls = toast({ title: 'first' });
    });
    expect(result.current.toasts[0].title).toBe('first');

    act(() => {
      const current = result.current.toasts[0];
      controls?.update({ ...current, id: controls.id, title: 'updated' });
    });
    expect(result.current.toasts[0].title).toBe('updated');

    act(() => {
      controls?.dismiss();
      controls?.dismiss(); // deferred removal is queued only once
    });
    expect(result.current.toasts[0].open).toBe(false);

    act(() => {
      vi.advanceTimersByTime(1_000_000);
    });
    expect(result.current.toasts).toHaveLength(0);
  });

  it('dismisses all toasts when dismiss is called without an id', async () => {
    vi.useFakeTimers();
    const { toast, useToast } = await loadToastModule();

    const { result } = renderHook(() => useToast());
    act(() => {
      toast({ title: 'one' });
    });
    act(() => {
      result.current.dismiss();
    });
    expect(result.current.toasts[0].open).toBe(false);
    act(() => {
      vi.advanceTimersByTime(1_000_000);
    });
    expect(result.current.toasts).toHaveLength(0);
  });
});
