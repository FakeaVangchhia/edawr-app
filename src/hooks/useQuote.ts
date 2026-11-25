import { useEffect, useState } from 'react';
import { quoteSignature } from '@/lib/delivery';
import { quoteBasket } from '@/lib/store-api';
import type { BasketQuote, CartLine, DeliveryType, PaymentMethod } from '@/types';

/**
 * What this basket costs, according to the server.
 *
 * The **only** source of money figures in the storefront. The cart and the
 * checkout both read from here, so the number a customer sees before paying is
 * produced by the same code that will charge them.
 *
 * The quote is keyed on a signature of the basket, the chosen speed *and* the
 * way of paying — switching tier, or switching from UPI to cash, changes the
 * bill without changing a single line, and leaving either out of the key would
 * show one choice's price under another's selection. Comparing the signature also means a response that arrives out of
 * order is discarded rather than displayed.
 */
export interface QuoteState {
  quote: BasketQuote | null;
  /** True while the current basket has no matching quote yet. */
  isLoading: boolean;
  error: string;
}

export function useQuote(
  lines: CartLine[],
  deliveryType: DeliveryType,
  /** Cash carries its own fee, so the bill depends on this too. */
  paymentMethod: PaymentMethod,
  /**
   * False until the basket has been read from storage. The lines are the empty
   * placeholder until then, and quoting them is a request for a zeroed bill
   * that the real basket replaces a frame later.
   */
  enabled = true,
): QuoteState {
  const signature = quoteSignature(lines, deliveryType, paymentMethod);
  const [state, setState] = useState<{
    signature: string;
    quote: BasketQuote | null;
    error: string;
  } | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();

    quoteBasket(lines, deliveryType, paymentMethod, controller.signal)
      .then((quote) => {
        // The catch below checks this and the success path did not, so a quote
        // that resolved after the basket changed still wrote itself into state.
        // It was mostly invisible because `signature` is compared on render and
        // a stale entry is ignored — but it is a write to an unmounted tree the
        // moment the customer leaves the page mid-request.
        if (controller.signal.aborted) return;
        setState({ signature, quote, error: '' });
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        setState({
          signature,
          quote: null,
          error:
            caught instanceof Error
              ? caught.message
              : 'We could not price your basket just now.',
        });
      });

    return () => controller.abort();
    // `signature` is the real dependency: it changes exactly when the basket,
    // the tier or the method does, and `lines` is a fresh array on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, enabled]);

  const current = state?.signature === signature ? state : null;

  return {
    quote: current?.quote ?? null,
    // Derived, not stored — nothing sets a loading flag inside an effect.
    isLoading: current === null,
    error: current?.error ?? '',
  };
}
