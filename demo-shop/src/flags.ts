import flagsmith from '@flagsmith/flagsmith';

/**
 * The shop reads six flags from a real Flagsmith environment through the official browser SDK.
 * Each visitor is an identity with a `device` trait, so Flagsmith segments can target mobile users.
 */
export interface ExpressPayConfig {
  mode: string;
  label: string;
  providers?: string[]; // the one_tap variant leaves this out
  confirm_step?: boolean;
}

export interface ShopFlags {
  promoBanner: 'short' | 'tall' | null;
  stickyCheckoutBar: boolean;
  newCheckoutForm: boolean;
  expressPay: ExpressPayConfig | null;
  darkMode: boolean;
  freeShippingBar: string | null;
}

export const device = (): 'mobile' | 'desktop' => (window.matchMedia('(max-width: 768px)').matches ? 'mobile' : 'desktop');

function visitorId(): string {
  // `?user=` lets a test (or FlagMatrix's live re-check) pick the identity; otherwise one id per browser.
  const fromUrl = new URLSearchParams(location.search).get('user');
  if (fromUrl) {
    localStorage.setItem('pebble-visitor', fromUrl);
    return fromUrl;
  }
  let id = localStorage.getItem('pebble-visitor');
  if (!id) {
    id = 'visitor-' + Math.random().toString(36).slice(2, 10);
    localStorage.setItem('pebble-visitor', id);
  }
  return id;
}

function read(): ShopFlags {
  const promo = flagsmith.hasFeature('promo_banner') ? String(flagsmith.getValue('promo_banner') ?? 'short') : null;
  let express: ExpressPayConfig | null = null;
  if (flagsmith.hasFeature('express_pay')) {
    const raw = flagsmith.getValue('express_pay');
    try {
      express = typeof raw === 'string' ? JSON.parse(raw) : (raw as unknown as ExpressPayConfig);
    } catch {
      express = null;
    }
  }
  return {
    promoBanner: promo === 'tall' ? 'tall' : promo ? 'short' : null,
    stickyCheckoutBar: flagsmith.hasFeature('sticky_checkout_bar'),
    newCheckoutForm: flagsmith.hasFeature('new_checkout_form'),
    expressPay: express,
    darkMode: flagsmith.hasFeature('dark_mode'),
    freeShippingBar: flagsmith.hasFeature('free_shipping_bar') ? String(flagsmith.getValue('free_shipping_bar') ?? 'Free shipping on orders over $50') : null,
  };
}

export async function initFlags(): Promise<ShopFlags> {
  const api = import.meta.env.FLAGSMITH_EDGE_URL || 'https://edge.api.flagsmith.com/api/v1/';
  try {
    await flagsmith.init({
      environmentID: import.meta.env.FLAGSMITH_ENVIRONMENT_KEY,
      api,
      identity: visitorId(),
      traits: { device: device() },
      enableAnalytics: true,
      enableEvents: true,
      eventProcessorConfig: { flushInterval: 2000 },
    });
  } catch (e) {
    console.warn('Flagsmith unavailable, using defaults', e);
  }
  return read();
}

export function track(event: string, value?: number) {
  try {
    flagsmith.trackEvent(event, value === undefined ? undefined : { value });
    void flagsmith.flushEvents();
  } catch {
    /* events are optional */
  }
}
