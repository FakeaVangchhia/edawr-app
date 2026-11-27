import { enqueue, type QueuedToast } from '@/lib/toast-queue';

type T = QueuedToast & { message: string };

const toast = (id: number, message: string, key?: string): T => ({ id, message, key });

describe('enqueue', () => {
  it('stacks toasts without a key', () => {
    const queue = enqueue(enqueue([], toast(1, 'a'), 3), toast(2, 'b'), 3);
    expect(queue.map((t) => t.message)).toEqual(['a', 'b']);
  });

  it('replaces a toast with the same key, in place, instead of adding one', () => {
    // The session-ended case: the API layer's generic notice, then the
    // screen's explanation of it.
    let queue = enqueue([], toast(1, 'Added to basket'), 3);
    queue = enqueue(queue, toast(2, 'You have been signed out.', 'session-ended'), 3);
    queue = enqueue(queue, toast(3, 'Sign in to place your order', 'session-ended'), 3);

    expect(queue.map((t) => t.message)).toEqual(['Added to basket', 'Sign in to place your order']);
    // A fresh numeric id, so the replaced toast gets a fresh timer.
    expect(queue[1].id).toBe(3);
  });

  it('adds a keyed toast normally when nothing with that key is showing', () => {
    const queue = enqueue([toast(1, 'a', 'other')], toast(2, 'b', 'session-ended'), 3);
    expect(queue.map((t) => t.message)).toEqual(['a', 'b']);
  });

  it('still drops the oldest past the limit', () => {
    let queue: T[] = [];
    for (let i = 1; i <= 4; i++) queue = enqueue(queue, toast(i, `t${i}`), 3);
    expect(queue.map((t) => t.message)).toEqual(['t2', 't3', 't4']);
  });
});
