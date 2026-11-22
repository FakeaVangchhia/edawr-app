import { paymentPageUrl } from '@/lib/web-payment';

describe('paymentPageUrl', () => {
  it('points at the storefront order page for the token', () => {
    expect(paymentPageUrl('abc123', 'https://edawr.in')).toBe('https://edawr.in/order/abc123');
  });

  it('tolerates a trailing slash on the base', () => {
    expect(paymentPageUrl('abc', 'https://edawr.in/')).toBe('https://edawr.in/order/abc');
  });

  it('encodes the token so it cannot escape the path', () => {
    expect(paymentPageUrl('a/b?c', 'https://edawr.in')).toBe('https://edawr.in/order/a%2Fb%3Fc');
  });
});
