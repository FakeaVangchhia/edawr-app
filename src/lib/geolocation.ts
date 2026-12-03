/**
 * Capturing the customer's position at checkout, and never insisting on it.
 *
 * The order rows have carried `customer_latitude`/`longitude` since the first
 * schema and the storefront never sent them, so the server applied its defaults
 * — which were the *store's own coordinates*. Every order was therefore recorded
 * as 0.00 km from every rider: the service-radius filter matched everyone,
 * "nearest first" degenerated to ordering by id, and the rider app displayed a
 * confident, false `0.0 km` on the offer card.
 *
 * Two rules shape everything here:
 *
 * **It is opt-in and it never blocks.** Reading a position shows an OS
 * permission prompt. Someone who dismisses it, or whose device cannot get a fix
 * indoors, still typed an address a rider can read — turning them away would
 * cost a real order to improve a routing hint. Every failure path here resolves
 * to `null` rather than rejecting.
 *
 * **The distance check here is advice, not enforcement.** `api/checkout.py`
 * refuses an out-of-area address regardless of what this file concluded; this
 * exists so the customer finds out on the address form instead of after filling
 * in the whole thing. Same reasoning as the quote endpoint, and the opposite of
 * the money rule: a *warning* computed on the client is a convenience, whereas a
 * *price* computed on the client is a second pricing engine.
 *
 * Ported from `edawr-frontend/src/lib/geolocation.ts`. `requestPosition` is
 * rewritten onto `expo-location` because `navigator.geolocation` does not exist
 * in React Native; the three maths functions below it are untouched, and the
 * `GeolocationResult` shape is deliberately unchanged so every caller is too.
 */
import * as Location from 'expo-location';

/** Earth's mean radius. The same constant `api/dispatch.py` uses. */
const EARTH_RADIUS_KM = 6371.0;

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/** Why a position could not be read, phrased for a customer rather than a log. */
export type GeolocationFailure =
  | 'unsupported'
  | 'denied'
  /**
   * Allowed, but only approximately: the customer chose "Approximate" in the
   * OS prompt (Android 12+, iOS 14+). Every fix is then a kilometre or more
   * out, so none is read. Only the Settings app can change it.
   */
  | 'approximate'
  /** A fix arrived, but rougher than `PRECISE_ENOUGH_M`. */
  | 'imprecise'
  | 'unavailable'
  | 'timeout';

/**
 * The roughest fix worth sending a rider to, in metres.
 *
 * A position from this file becomes the order's delivery pin, and the rider's
 * Navigate aims straight at it. On Aizawl's ridges a couple of hundred metres
 * is a different road or a different level of the hill, so a rougher fix is
 * worse than none: the typed address is still there, and it does not point
 * the rider somewhere confidently wrong.
 */
export const PRECISE_ENOUGH_M = 150;

/**
 * Whether the customer granted location only approximately.
 *
 * Read from the permission rather than the fix, so the message can say *why*
 * (a setting) instead of guessing at signal. Both fields are absent on older
 * OS versions, which never offered the choice.
 */
export function isApproximate(permission: Location.LocationPermissionResponse): boolean {
  return permission.ios?.accuracy === 'reduced' || permission.android?.accuracy === 'coarse';
}

export interface GeolocationResult {
  coords: Coordinates | null;
  failure: GeolocationFailure | null;
  /**
   * The fix's radius in metres, when the device said. Only the tracking screen
   * reads it — it goes to the rider so "the customer is here" comes with "give
   * or take fifty metres" — and it is absent, not null, on every failure path.
   */
  accuracyM?: number | null;
}

/**
 * The web copy named a browser and a site, which reads as nonsense on a phone.
 * The `denied` line has to say where the setting actually is, because on a phone
 * — unlike a browser — the customer cannot re-prompt themselves by reloading.
 */
export const GEOLOCATION_MESSAGES: Record<GeolocationFailure, string> = {
  unsupported: 'This device cannot share a location. Your address is enough.',
  denied: 'Location is off for eDawr in your phone settings. Your typed address is enough.',
  approximate:
    'eDawr only has your approximate location. Turn on Precise location for eDawr in your phone settings. Your typed address is enough.',
  imprecise:
    'Your phone could only place you roughly, not closely enough to guide a rider. Try again near a window. Your typed address is enough.',
  unavailable: 'We could not get a fix just now. Your typed address is enough.',
  timeout: 'That took too long. Your typed address is enough.',
};

/**
 * Ask the device where the customer is.
 *
 * Resolves rather than rejects on every failure, because none of them is an
 * error the customer has to act on — the address field is the real input and
 * this is a hint layered on top of it. That contract is why the whole body is
 * inside one `try`.
 *
 * **`High` accuracy, unlike the rider app's `Balanced`.** This position is
 * where the bag is delivered, not a progress dot, and it is read once per tap
 * rather than every few seconds for a shift, so the battery argument that
 * settles the rider app does not apply. `Balanced` is the Wi-Fi-and-towers
 * mode, typically good to about a hundred metres.
 *
 * Fifteen seconds, because a GPS lock takes longer than a tower fix, more so
 * indoors.
 *
 * **The permission is only ever requested once per install by the OS.** Asking
 * again after a denial does not re-prompt — it returns `denied` immediately —
 * which is why the copy for that case has to point at the settings app rather
 * than suggest trying again.
 */
export async function requestPosition(timeoutMs = 15_000): Promise<GeolocationResult> {
  try {
    let permission = await Location.getForegroundPermissionsAsync();

    if (permission.status !== Location.PermissionStatus.GRANTED) {
      // Only prompt when the OS will actually show something. Calling request
      // after a hard denial resolves instantly with the same answer, and doing
      // it on every tap makes the button look broken.
      if (!permission.canAskAgain) return { coords: null, failure: 'denied' };
      permission = await Location.requestForegroundPermissionsAsync();
    }

    if (permission.status !== Location.PermissionStatus.GRANTED) {
      return { coords: null, failure: 'denied' };
    }
    if (isApproximate(permission)) return { coords: null, failure: 'approximate' };

    // `expo-location` has no timeout option of its own — it waits for the OS
    // indefinitely — so the race is the timeout. Indoors on a cold GPS this is
    // the branch that actually fires. Cleared either way, so a fix that wins
    // does not leave the timer running.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const position = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      }),
    ]).finally(() => clearTimeout(timer));

    if (position === 'timeout') return { coords: null, failure: 'timeout' };

    const accuracyM =
      typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)
        ? position.coords.accuracy
        : null;

    // A device that reports no radius is let through: there is nothing to
    // judge it by, and the permission above already said precise.
    if (accuracyM !== null && accuracyM > PRECISE_ENOUGH_M) {
      return { coords: null, failure: 'imprecise' };
    }

    return {
      coords: {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      },
      failure: null,
      accuracyM,
    };
  } catch {
    // Location services switched off at the OS level throws rather than
    // returning a status, and so does a device with no location hardware. Both
    // are `unavailable`: the customer has to change something outside this app,
    // and the copy for that case already says the typed address is enough.
    return { coords: null, failure: 'unavailable' };
  }
}

/**
 * Whether location is already allowed, without ever asking.
 *
 * For the tracking map's "you are here" dot: drawing it is a nicety, and a
 * permission prompt that appears just because a map scrolled into view is the
 * reliable way to earn a permanent refusal. Resolves false on any failure.
 */
export async function hasLocationPermission(): Promise<boolean> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    return status === Location.PermissionStatus.GRANTED;
  } catch {
    return false;
  }
}

/**
 * Great-circle distance in kilometres.
 *
 * Straight-line, not travel distance. Aizawl is built on ridges, so the road
 * between two points can be several times this — which is why it decides only
 * whether an address is *plausibly* inside the delivery area, and is never shown
 * to anyone as a journey length.
 */
export function haversineKm(from: Coordinates, to: Coordinates): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

  const dLat = toRadians(to.latitude - from.latitude);
  const dLon = toRadians(to.longitude - from.longitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(from.latitude)) *
      Math.cos(toRadians(to.latitude)) *
      Math.sin(dLon / 2) ** 2;

  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Initial bearing from one point to another, in degrees clockwise from north,
 * in `[0, 360)`. Ported from the storefront; used by the tracking screen to say
 * "coming from the north-east", and for nothing that decides anything.
 */
export function bearingDegrees(from: Coordinates, to: Coordinates): number {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);
  const dLon = toRadians(to.longitude - from.longitude);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  const degrees = (Math.atan2(y, x) * 180) / Math.PI;
  return (degrees + 360) % 360;
}

const COMPASS_POINTS = [
  'north',
  'north-east',
  'east',
  'south-east',
  'south',
  'south-west',
  'west',
  'north-west',
] as const;

/** A bearing as a word a person would use: 0 → "north", 100 → "east". */
export function compassPoint(bearing: number): (typeof COMPASS_POINTS)[number] {
  const normalised = ((bearing % 360) + 360) % 360;
  return COMPASS_POINTS[Math.round(normalised / 45) % 8];
}

export interface DeliveryArea {
  store_latitude: number;
  store_longitude: number;
  delivery_radius_km: number;
}

/**
 * Whether a captured position is inside the store's delivery area.
 *
 * `null` means "no opinion" — either nothing was captured, or the store config
 * has not arrived yet. The caller must treat that as *allowed*, never as
 * refused: an unknown position is a supported way to order, and a config
 * request that is still in flight must not block a checkout.
 */
export function isDeliverable(
  coords: Coordinates | null,
  area: DeliveryArea | null | undefined,
): boolean | null {
  if (!coords || !area) return null;

  const distance = haversineKm(
    { latitude: area.store_latitude, longitude: area.store_longitude },
    coords,
  );
  return distance <= area.delivery_radius_km;
}

/** How far a position is from the store, rounded for display. `null` if unknown. */
export function distanceFromStore(
  coords: Coordinates | null,
  area: DeliveryArea | null | undefined,
): number | null {
  if (!coords || !area) return null;

  return (
    Math.round(
      haversineKm(
        { latitude: area.store_latitude, longitude: area.store_longitude },
        coords,
      ) * 10,
    ) / 10
  );
}
