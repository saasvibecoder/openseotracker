/**
 * Payment provider abstraction (Phase 8).
 *
 * `BillingProvider` decouples billing logic from any single payment vendor.
 * The bundled adapter is Stripe Billing over its REST API — no SDK, plain
 * `fetch` + Web Crypto, so it runs in Workers without Node polyfills. Hosted
 * Checkout and the provider portal are used exclusively: card data never
 * touches this application.
 *
 * Live Stripe verification is blocked in this environment (no credentials);
 * webhook handling is tested with deterministic signed fixtures.
 */

import { ProviderNotConfiguredError, ValidationError } from '@/server/domain/errors';

const STRIPE_API = 'https://api.stripe.com/v1';

export interface CheckoutSessionInput {
  orgId: string;
  planSlug: string;
  interval: 'monthly' | 'yearly';
  priceId: string;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSessionResult {
  sessionId: string;
  url: string;
}

export interface ProviderSubscriptionSnapshot {
  providerSubscriptionId: string;
  status: string;
  planSlug: string | null;
  priceId: string | null;
  interval: 'monthly' | 'yearly' | null;
  currentPeriodStart: number | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  providerCustomerId: string | null;
}

export interface ProviderInvoiceSnapshot {
  providerInvoiceId: string;
  providerSubscriptionId: string | null;
  amountCents: number;
  currency: string;
  status: string;
  invoiceUrl: string | null;
  paidAt: number | null;
  dueAt: number | null;
}

export interface BillingProvider {
  readonly name: string;
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionResult>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Maps a provider webhook body into a typed event snapshot. */
  parseEvent(payload: Record<string, unknown>): ProviderEvent;
  /** Verifies a webhook signature over the raw body; rejects replays. */
  verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
    toleranceSeconds?: number,
  ): Promise<void>;
}

export type ProviderEvent =
  | {
      kind: 'subscription';
      type: string;
      eventId: string;
      subscription: ProviderSubscriptionSnapshot;
    }
  | { kind: 'invoice'; type: string; eventId: string; invoice: ProviderInvoiceSnapshot }
  | { kind: 'unknown'; type: string; eventId: string };

export function buildBillingProvider(config: {
  secretKey: string | undefined;
  webhookSecret: string | undefined;
}): StripeBillingProvider | null {
  if (!config.secretKey) return null;
  return new StripeBillingProvider(config.secretKey, config.webhookSecret ?? null);
}

export class StripeBillingProvider implements BillingProvider {
  readonly name = 'stripe';

  constructor(
    private readonly secretKey: string,
    private readonly webhookSecret: string | null,
  ) {}

  private async request<T>(path: string, body: Record<string, string>): Promise<T> {
    const response = await fetch(`${STRIPE_API}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(body).toString(),
    });
    const json = (await response.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };
    if (!response.ok) {
      throw new ValidationError(json.error?.message ?? 'Payment provider request failed');
    }
    return json as T;
  }

  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSessionResult> {
    return this.request<CheckoutSessionResult>('/checkout/sessions', {
      mode: 'subscription',
      'line_items[0][price]': input.priceId,
      'line_items[0][quantity]': '1',
      customer_email: input.customerEmail,
      client_reference_id: input.orgId,
      'metadata[org_id]': input.orgId,
      'metadata[plan_slug]': input.planSlug,
      'metadata[interval]': input.interval,
      'subscription_data[metadata][org_id]': input.orgId,
      'subscription_data[metadata][plan_slug]': input.planSlug,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    });
  }

  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    return this.request<{ url: string }>('/billing_portal/sessions', {
      customer: input.customerId,
      return_url: input.returnUrl,
    });
  }

  parseEvent(payload: Record<string, unknown>): ProviderEvent {
    const eventId = String(payload.id ?? '');
    const type = String(payload.type ?? '');
    const data = (payload.data as { object?: Record<string, unknown> } | undefined)?.object ?? {};

    if (type.startsWith('customer.subscription') || type === 'checkout.session.completed') {
      const subscriptionObject =
        type === 'checkout.session.completed'
          ? ((data.subscription as Record<string, unknown> | undefined) ?? data)
          : data;
      return {
        kind: 'subscription',
        type,
        eventId,
        subscription: mapStripeSubscription(subscriptionObject),
      };
    }
    if (type.startsWith('invoice')) {
      return {
        kind: 'invoice',
        type,
        eventId,
        invoice: {
          providerInvoiceId: String(data.id ?? ''),
          providerSubscriptionId: (data.subscription as string | undefined) ?? null,
          amountCents: Number(data.amount_paid ?? data.amount_due ?? 0),
          currency: String(data.currency ?? 'usd'),
          status: String(data.status ?? 'open'),
          invoiceUrl: (data.hosted_invoice_url as string | undefined) ?? null,
          paidAt: data.status === 'paid' ? Math.floor(Date.now() / 1000) : null,
          dueAt: null,
        },
      };
    }
    return { kind: 'unknown', type, eventId };
  }

  /**
   * Verifies a Stripe webhook signature header (`t=…,v1=…`) against the raw
   * body using HMAC-SHA-256. Rejects missing secrets, stale timestamps
   * (replay protection, 5-minute tolerance) and signature mismatches.
   */
  async verifyWebhookSignature(
    rawBody: string,
    signatureHeader: string | null,
    toleranceSeconds = 300,
  ): Promise<void> {
    if (!this.webhookSecret) {
      throw new ProviderNotConfiguredError('STRIPE_WEBHOOK_SECRET is not configured');
    }
    if (!signatureHeader) {
      throw new ValidationError('Missing webhook signature');
    }
    const parts = new Map(
      signatureHeader.split(',').map((part) => {
        const [key, value] = part.split('=', 2);
        return [key?.trim() ?? '', value?.trim() ?? ''];
      }),
    );
    const timestamp = parts.get('t');
    const signature = parts.get('v1');
    if (!timestamp || !signature) {
      throw new ValidationError('Malformed webhook signature');
    }
    const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
    if (!Number.isFinite(age) || age > toleranceSeconds) {
      throw new ValidationError('Webhook timestamp outside tolerance (possible replay)');
    }
    const key = new TextEncoder().encode(this.webhookSecret);
    const message = new TextEncoder().encode(`${timestamp}.${rawBody}`);
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      key,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign('HMAC', cryptoKey, message);
    const expected = Array.from(new Uint8Array(mac))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    if (!timingSafeEqualHex(expected, signature)) {
      throw new ValidationError('Webhook signature mismatch');
    }
  }
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function mapStripeSubscription(object: Record<string, unknown>): ProviderSubscriptionSnapshot {
  const items =
    (object.items as { data?: { price?: Record<string, unknown> }[] } | undefined)?.data ?? [];
  const price = items[0]?.price ?? {};
  const metadata = (object.metadata as Record<string, string> | undefined) ?? {};
  return {
    providerSubscriptionId: String(object.id ?? ''),
    status: String(object.status ?? 'incomplete'),
    planSlug: metadata.plan_slug ?? null,
    priceId: String(price.id ?? '') || null,
    interval:
      ((price.recurring as { interval?: string } | undefined)?.interval as
        'monthly' | 'yearly' | undefined) ?? null,
    currentPeriodStart: (object.current_period_start as number | undefined) ?? null,
    currentPeriodEnd: (object.current_period_end as number | undefined) ?? null,
    cancelAtPeriodEnd: Boolean(object.cancel_at_period_end),
    providerCustomerId: (object.customer as string | undefined) ?? null,
  };
}
