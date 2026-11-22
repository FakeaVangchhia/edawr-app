import Constants from 'expo-constants';
import { Linking } from 'react-native';

/**
 * Online payment from the app, through the storefront's own order page.
 *
 * Razorpay's React Native SDK is a native module: it cannot run in Expo Go
 * and needs a custom dev/release build plus its own config plugin. The
 * storefront already has a tested Razorpay Checkout flow on
 * `/order/<token>` ("Pay now"), so the app hands the customer to that page in
 * the browser and its own tracking screen picks up the result — it refreshes
 * whenever the app returns to the foreground and polls every ten seconds.
 *
 * Nothing about money crosses here: the URL carries only the tracking token,
 * which is already the whole credential for that order's public page, and the
 * server checks the payment against Razorpay before the order moves.
 */

const DEFAULT_STOREFRONT = 'https://edawr.in';

const configured: unknown = (Constants.expoConfig?.extra as { storefrontUrl?: unknown } | undefined)
  ?.storefrontUrl;

/** Where the storefront lives. Env beats app.json beats the production site. */
export const STOREFRONT_URL = (
  process.env.EXPO_PUBLIC_STOREFRONT_URL?.trim() ||
  (typeof configured === 'string' && configured.trim()) ||
  DEFAULT_STOREFRONT
).replace(/\/+$/, '');

export function paymentPageUrl(token: string, base: string = STOREFRONT_URL): string {
  return `${base.replace(/\/+$/, '')}/order/${encodeURIComponent(token)}`;
}

/** Open the payment page. Resolves false if the device could not open it. */
export async function openWebPayment(token: string): Promise<boolean> {
  try {
    await Linking.openURL(paymentPageUrl(token));
    return true;
  } catch {
    return false;
  }
}
