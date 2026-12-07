function getStripeCheckoutUrl(value: string | undefined) {
  if (!value?.trim()) return undefined;

  try {
    const url = new URL(value.trim());

    if (
      url.protocol === 'https:' &&
      ['buy.stripe.com', 'checkout.stripe.com'].includes(url.host) &&
      !url.username &&
      !url.password &&
      url.pathname.length > 1
    ) {
      return url.href;
    }
  } catch {
    return undefined;
  }
}

export const stripeCheckoutUrl = getStripeCheckoutUrl(import.meta.env.VITE_STRIPE_PAYMENT_LINK);
