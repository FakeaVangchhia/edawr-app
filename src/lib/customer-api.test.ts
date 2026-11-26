
import { resetStorage, seedStorage } from './test-storage';
import { stubGlobal, unstubAllGlobals } from './test-globals';
import { ApiError, authRequest, setSessionExpiredHandler } from '@/lib/api';
import { placeOrder } from '@/lib/store-api';
import { clearSession, readSession, saveSession } from '@/lib/session';
import type { CartLine } from '@/types';

/**
 * Where the session meets the network.
 *
 * Three properties, each of which fails in a way nobody would notice quickly:
 *
 *   1. **A 401 ends the session; a 403 and a dropped connection do not.** Sign
 *      someone out because their wifi blinked and they lose their basket on a
 *      train.
 *   2. **`placeOrder` never sends a request signed out.** Checkout needs an
 *      account; it refuses locally with the server's own 401.
 *   3. **A stale token ends the session instead of retrying as a guest**, and
 *      the idempotency key survives the trip to sign-in and back, so the order
 *      placed afterwards is still deduplicated against the attempt before.
 */

const fetchMock = jest.fn();

const SESSION = {
  accessToken: 'a-token',
  id: 7,
  phone: '+919812345678',
  name: 'Lalringa',
  phoneVerified: false,
};

const LINES: CartLine[] = [
  {
    // Only `id` and `quantity` reach the wire, so the rest of the product is
    // not worth constructing; `unknown` first because the partial shape does
    // not overlap StoreProduct enough for a direct assertion.
    product: { id: 3, name: 'Milk', price: 62 } as unknown as CartLine['product'],
    quantity: 2,
  },
];

const DETAILS = {
  customer_name: 'Lalringa',
  customer_phone: '+919812345678',
  customer_address: 'Chanmari, Aizawl, near the church',
};

const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  // Through the store, not just localStorage: `createLocalStore` caches its
  // parsed snapshot, so clearing storage alone leaves the previous test's
  // session still attached to every request.
  clearSession();
  resetStorage();
  stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  unstubAllGlobals();
  fetchMock.mockReset();
  setSessionExpiredHandler(undefined);
  clearSession();
  resetStorage();
});

const headerOf = (call: number) =>
  new Headers(fetchMock.mock.calls[call][1].headers).get('Authorization');

describe('authRequest', () => {
  it('attaches the stored token', async () => {
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ ok: true }));

    await authRequest('/api/customer/orders');

    expect(headerOf(0)).toBe('Bearer a-token');
  });

  it('sends no header when signed out', async () => {
    fetchMock.mockImplementation(json({ ok: true }));

    await authRequest('/api/customer/orders');

    expect(headerOf(0)).toBeNull();
  });

  it('reads the token fresh on every call', async () => {
    // Signing out in another tab has to take effect on this tab's next
    // request, not whenever it happens to re-render.
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ ok: true }));

    await authRequest('/api/customer/orders');
    saveSession({ ...SESSION, accessToken: 'a-newer-token' });
    await authRequest('/api/customer/orders');

    expect(headerOf(1)).toBe('Bearer a-newer-token');
  });
});

describe('what ends a session', () => {
  it('a 401 clears the stored session and calls the handler', async () => {
    saveSession(SESSION);
    const onExpired = jest.fn();
    setSessionExpiredHandler(onExpired);
    fetchMock.mockImplementation(json({ detail: 'Signed out.' }, 401));

    await expect(authRequest('/api/customer/orders')).rejects.toBeInstanceOf(ApiError);

    expect(readSession()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('a 403 does not', async () => {
    // "I know who you are and you may not do this" must leave the customer
    // signed in.
    saveSession(SESSION);
    const onExpired = jest.fn();
    setSessionExpiredHandler(onExpired);
    fetchMock.mockImplementation(json({ detail: 'Not allowed.' }, 403));

    await expect(authRequest('/api/customer/orders')).rejects.toBeInstanceOf(ApiError);

    expect(readSession()).not.toBeNull();
    expect(onExpired).not.toHaveBeenCalled();
  });

  it('a network failure does not', async () => {
    saveSession(SESSION);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(authRequest('/api/customer/orders')).rejects.toBeTruthy();

    expect(readSession()).not.toBeNull();
  });
});

describe('placeOrder and the session', () => {
  it('refuses to send at all when signed out — there is no guest checkout', async () => {
    fetchMock.mockImplementation(json({ id: 1, tracking_token: 't' }));

    const attempt = placeOrder(LINES, DETAILS, 'instant');

    // The same 401 the server would give, so the screen has one case to handle.
    await expect(attempt).rejects.toMatchObject({ status: 401 });
    await expect(attempt).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('attaches the token when signed in', async () => {
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ id: 1, tracking_token: 't' }));

    await placeOrder(LINES, DETAILS, 'instant');

    expect(headerOf(0)).toBe('Bearer a-token');
  });

  it('does not retry as a guest when the token is stale — it ends the session', async () => {
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ detail: 'Signed out.' }, 401));

    await expect(placeOrder(LINES, DETAILS, 'instant')).rejects.toMatchObject({ status: 401 });

    // One attempt, and the session is gone: the checkout screen sees that and
    // sends the customer to sign in, then back with the same basket.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(readSession()).toBeNull();
  });

  it('keeps the same idempotency key across a sign-in detour', async () => {
    // The key comes from the basket, not the session, so the attempt after
    // signing back in is still deduplicated against the one before.
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ detail: 'Signed out.' }, 401));
    await placeOrder(LINES, DETAILS, 'instant').catch(() => undefined);

    saveSession(SESSION);
    fetchMock.mockImplementation(json({ id: 1, tracking_token: 't' }));
    await placeOrder(LINES, DETAILS, 'instant');

    const keyOf = (call: number) =>
      new Headers(fetchMock.mock.calls[call][1].headers).get('Idempotency-Key');
    expect(keyOf(1)).toBe(keyOf(0));
  });

  it('still carries no money in the body', async () => {
    // The money boundary, guarded cheaply from this side too: ids, quantities
    // and contact details only. The server reads no price, fee or total.
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ id: 1, tracking_token: 't' }));

    await placeOrder(LINES, DETAILS, 'instant');

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    // `payment_method` is a closed choice like the tier: how to pay, never how much.
    expect(Object.keys(body).sort()).toEqual(
      [
        'customer_address',
        'customer_name',
        'customer_phone',
        'delivery_type',
        'items',
        'payment_method',
      ].sort(),
    );
    expect(body.payment_method).toBe('cod');
    expect(body.items).toEqual([{ product_id: 3, quantity: 2 }]);
  });

  it('asks for online payment only when told to, and still sends no amount', async () => {
    saveSession(SESSION);
    fetchMock.mockImplementation(json({ id: 1, tracking_token: 't' }));

    await placeOrder(LINES, DETAILS, 'instant', 'online');

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.payment_method).toBe('online');
    for (const key of ['amount', 'grand_total', 'total', 'price']) {
      expect(body).not.toHaveProperty(key);
    }
  });
});
