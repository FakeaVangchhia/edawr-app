import { stubGlobal, unstubAllGlobals } from './test-globals';
import {
  bearingDegrees,
  compassPoint,
  distanceFromStore,
  haversineKm,
  isDeliverable,
  PRECISE_ENOUGH_M,
  requestPosition,
  type Coordinates,
} from './geolocation';

/**
 * The delivery-area check the customer sees before they fill in a form.
 *
 * The server refuses an out-of-area address regardless of what this concludes,
 * so none of it is a security boundary. What it has to get right is the
 * *third* state: an unknown position must read as "no opinion", never as
 * "refused" — geolocation is opt-in, and a customer who declines the browser
 * prompt still typed an address a rider can read.
 */

const STORE: Coordinates = { latitude: 23.7272, longitude: 92.7178 };
const AREA = { store_latitude: 23.7272, store_longitude: 92.7178, delivery_radius_km: 8 };

describe('haversineKm', () => {
  it('is zero for a point measured against itself', () => {
    expect(haversineKm(STORE, STORE)).toBe(0);
  });

  it('is symmetric', () => {
    const elsewhere = { latitude: 23.75, longitude: 92.73 };
    expect(haversineKm(STORE, elsewhere)).toBeCloseTo(haversineKm(elsewhere, STORE), 10);
  });

  it('matches a known separation', () => {
    // Aizawl to Mumbai, roughly 2,000 km. Loose tolerance on purpose: this
    // asserts the formula is not out by a factor, not that it is a survey.
    const mumbai = { latitude: 19.076, longitude: 72.8777 };
    expect(haversineKm(STORE, mumbai)).toBeGreaterThan(1900);
    expect(haversineKm(STORE, mumbai)).toBeLessThan(2200);
  });

  it('measures a degree of latitude at about 111 km', () => {
    expect(haversineKm(STORE, { ...STORE, latitude: STORE.latitude + 1 })).toBeCloseTo(
      111.2,
      0,
    );
  });
});

describe('isDeliverable', () => {
  it('accepts a point inside the radius', () => {
    expect(isDeliverable({ latitude: 23.73, longitude: 92.72 }, AREA)).toBe(true);
  });

  it('refuses a point outside it', () => {
    expect(isDeliverable({ latitude: 19.076, longitude: 72.8777 }, AREA)).toBe(false);
  });

  it('treats the boundary itself as inside', () => {
    // One degree of latitude is ~111 km, so 8/111 degrees is the edge.
    const edge = { latitude: STORE.latitude + 8 / 111.2, longitude: STORE.longitude };
    expect(isDeliverable(edge, AREA)).toBe(true);
  });

  it('has no opinion when nothing was captured', () => {
    // Not `false`. An unshared position is a supported way to order, and a
    // caller that read this as a refusal would block every customer who
    // dismissed the browser prompt.
    expect(isDeliverable(null, AREA)).toBeNull();
  });

  it('has no opinion while the store config is still loading', () => {
    expect(isDeliverable({ latitude: 23.73, longitude: 92.72 }, null)).toBeNull();
    expect(isDeliverable({ latitude: 23.73, longitude: 92.72 }, undefined)).toBeNull();
  });

  it('follows the radius rather than a hardcoded one', () => {
    const far = { latitude: 23.8, longitude: 92.8 };
    expect(isDeliverable(far, AREA)).toBe(false);
    expect(isDeliverable(far, { ...AREA, delivery_radius_km: 50 })).toBe(true);
  });
});

describe('distanceFromStore', () => {
  it('rounds to one decimal for display', () => {
    const distance = distanceFromStore({ latitude: 23.8, longitude: 92.8 }, AREA);
    expect(distance).not.toBeNull();
    expect(distance).toBe(Math.round(distance! * 10) / 10);
  });

  it('is null when there is nothing to measure', () => {
    expect(distanceFromStore(null, AREA)).toBeNull();
    expect(distanceFromStore({ latitude: 23.73, longitude: 92.72 }, null)).toBeNull();
  });
});

jest.mock('expo-location', () => ({
  PermissionStatus: { GRANTED: 'granted', DENIED: 'denied', UNDETERMINED: 'undetermined' },
  Accuracy: { Balanced: 3, High: 4 },
  getForegroundPermissionsAsync: jest.fn(),
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
}));

// Imported after the mock so the module under test picks up the stub. The
// `require` is what jest's hoisting makes idiomatic here.
const Location = require('expo-location') as {
  getForegroundPermissionsAsync: jest.Mock;
  requestForegroundPermissionsAsync: jest.Mock;
  getCurrentPositionAsync: jest.Mock;
};

describe('requestPosition', () => {
  const granted = { status: 'granted', canAskAgain: true };
  const denied = { status: 'denied', canAskAgain: true };
  const deniedForever = { status: 'denied', canAskAgain: false };
  const undetermined = { status: 'undetermined', canAskAgain: true };

  it('returns the coordinates on success', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72 },
    });

    await expect(requestPosition()).resolves.toEqual({
      coords: { latitude: 23.73, longitude: 92.72 },
      failure: null,
      accuracyM: null,
    });
  });

  it('carries the accuracy radius when the device reports one', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72, accuracy: 18.5 },
    });

    await expect(requestPosition()).resolves.toMatchObject({ accuracyM: 18.5 });
  });

  it('asks for a high-accuracy fix, not the tower-and-Wi-Fi one', async () => {
    // This position is the delivery pin. `Balanced` is good to about a hundred
    // metres, which on a hillside is a different road.
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72, accuracy: 8 },
    });

    await requestPosition();

    expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: 4 });
  });

  it('refuses a fix too rough to guide a rider', async () => {
    // Sending it would point the rider somewhere confidently wrong; the typed
    // address is the better instruction.
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72, accuracy: PRECISE_ENOUGH_M + 1 },
    });

    await expect(requestPosition()).resolves.toEqual({ coords: null, failure: 'imprecise' });
  });

  it('accepts a fix exactly at the limit', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72, accuracy: PRECISE_ENOUGH_M },
    });

    await expect(requestPosition()).resolves.toEqual({
      coords: { latitude: 23.73, longitude: 92.72 },
      failure: null,
      accuracyM: PRECISE_ENOUGH_M,
    });
  });

  it('does not read a fix when iOS granted only approximate location', async () => {
    // Every fix would be a kilometre or more out. Saying so by name lets the
    // copy point at the Precise location switch instead of blaming the signal.
    Location.getForegroundPermissionsAsync.mockResolvedValue({
      ...granted,
      ios: { scope: 'whenInUse', accuracy: 'reduced' },
    });

    await expect(requestPosition()).resolves.toEqual({ coords: null, failure: 'approximate' });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('reports approximate when the Android prompt was answered "Approximate"', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue(undetermined);
    Location.requestForegroundPermissionsAsync.mockResolvedValue({
      ...granted,
      android: { accuracy: 'coarse' },
    });

    await expect(requestPosition()).resolves.toEqual({ coords: null, failure: 'approximate' });
    expect(Location.getCurrentPositionAsync).not.toHaveBeenCalled();
  });

  it('reads a fix when Android granted precise location', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue({
      ...granted,
      android: { accuracy: 'fine' },
    });
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72, accuracy: 12 },
    });

    await expect(requestPosition()).resolves.toMatchObject({ failure: null, accuracyM: 12 });
  });

  it('asks for permission when it has not been asked before', async () => {
    Location.getForegroundPermissionsAsync.mockResolvedValue(undetermined);
    Location.requestForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockResolvedValue({
      coords: { latitude: 23.73, longitude: 92.72 },
    });

    await expect(requestPosition()).resolves.toEqual({
      coords: { latitude: 23.73, longitude: 92.72 },
      failure: null,
      accuracyM: null,
    });
    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('resolves, never rejects, when permission is refused', async () => {
    // The whole contract of this function. A rejection here would have to be
    // caught at every call site, and the one that forgot would surface a
    // declined permission prompt as a failed checkout.
    Location.getForegroundPermissionsAsync.mockResolvedValue(undetermined);
    Location.requestForegroundPermissionsAsync.mockResolvedValue(denied);

    await expect(requestPosition()).resolves.toEqual({
      coords: null,
      failure: 'denied',
    });
  });

  it('does not re-prompt once the OS says it will not ask again', async () => {
    // Asking again after a hard denial resolves instantly with the same answer,
    // so calling it on every tap makes the button look broken. The copy for
    // `denied` points at Settings for exactly this reason.
    Location.getForegroundPermissionsAsync.mockResolvedValue(deniedForever);

    await expect(requestPosition()).resolves.toEqual({
      coords: null,
      failure: 'denied',
    });
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('gives up rather than waiting forever for a fix', async () => {
    // `expo-location` has no timeout of its own - it waits on the OS
    // indefinitely - so the race is the timeout. Indoors on a cold GPS this is
    // the branch that actually fires.
    jest.useFakeTimers();
    Location.getForegroundPermissionsAsync.mockResolvedValue(granted);
    Location.getCurrentPositionAsync.mockReturnValue(new Promise(() => {}));

    const pending = requestPosition(10_000);
    await jest.advanceTimersByTimeAsync(10_000);

    await expect(pending).resolves.toEqual({ coords: null, failure: 'timeout' });
    jest.useRealTimers();
  });

  it('reports unavailable when location services are off entirely', async () => {
    // Switched off at the OS level throws rather than returning a status, and
    // so does a device with no location hardware. Both need something changed
    // outside this app, which is what `unavailable` says.
    Location.getForegroundPermissionsAsync.mockRejectedValue(
      new Error('Location services are disabled'),
    );

    await expect(requestPosition()).resolves.toEqual({
      coords: null,
      failure: 'unavailable',
    });
  });
});

describe('bearingDegrees and compassPoint', () => {
  const STORE_POINT: Coordinates = { latitude: 23.7272, longitude: 92.7178 };

  it('is north for a point straight up the same meridian', () => {
    const bearing = bearingDegrees(STORE_POINT, { latitude: 23.8, longitude: 92.7178 });
    expect(bearing).toBeCloseTo(0, 5);
    expect(compassPoint(bearing)).toBe('north');
  });

  it('is east for a point along the same parallel', () => {
    const bearing = bearingDegrees(STORE_POINT, { latitude: 23.7272, longitude: 92.8 });
    expect(bearing).toBeGreaterThan(89);
    expect(bearing).toBeLessThan(91);
    expect(compassPoint(bearing)).toBe('east');
  });

  it('rounds a bearing to the nearest of eight points, and wraps', () => {
    expect(compassPoint(44)).toBe('north-east');
    expect(compassPoint(340)).toBe('north');
    expect(compassPoint(-90)).toBe('west');
  });
});
