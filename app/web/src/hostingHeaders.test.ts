// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

interface Rule {
  source: string;
  headers: { key: string; value: string }[];
}
const config = JSON.parse(
  readFileSync(new URL('../../firebase.json', import.meta.url)).toString(),
) as { hosting: { headers: Rule[] } };
const everywhere = new Map(
  config.hosting.headers.find((rule) => rule.source === '**')?.headers.map((h) => [h.key, h.value]),
);

describe('the headers Firebase Hosting sends with every page', () => {
  it.each([
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
    ['Strict-Transport-Security', 'max-age=31536000'],
    ['X-Frame-Options', 'DENY'],
  ])('%s: %s', (key, value) => {
    expect(everywhere.get(key)).toBe(value);
  });

  it('a content policy that runs no inline or foreign script', () => {
    // Report-only until staging shows no violations; then rename the header to enforce it.
    const policy =
      everywhere.get('Content-Security-Policy') ??
      everywhere.get('Content-Security-Policy-Report-Only') ??
      '';
    const rules = new Map(
      policy.split('; ').map((rule) => {
        const [name = '', ...sources] = rule.split(' ');
        return [name, sources];
      }),
    );
    expect(rules.get('default-src')).toEqual(["'self'"]);
    expect(rules.get('script-src')).toEqual([
      "'self'",
      'https://apis.google.com',
      // Card payments: Stripe's fields run inside RevenueCat's checkout.
      'https://js.stripe.com',
      'https://*.js.stripe.com',
      'https://*.clarity.ms', // Session recordings (src/analytics/clarity.ts).
    ]);
    expect(rules.get('connect-src')).toContain('https://*.clarity.ms');
    expect(rules.get('connect-src')).toContain('https://api-js.mixpanel.com');
    // Clarity's cookie sync, an image that redirects to Bing.
    expect(rules.get('img-src')).toContain('https://*.clarity.ms');
    expect(rules.get('img-src')).toContain('https://c.bing.com');
    expect(rules.get('font-src')).toEqual(["'self'", 'data:']);
    // Firebase sign-in: its two APIs, and the page its popup talks through.
    expect(rules.get('connect-src')).toContain('https://identitytoolkit.googleapis.com');
    expect(rules.get('connect-src')).toContain('https://securetoken.googleapis.com');
    expect(rules.get('connect-src')).toContain('https://api.revenuecat.com');
    expect(rules.get('connect-src')).toContain('https://api.stripe.com');
    expect(rules.get('frame-src')).toEqual([
      'https://smartbell-app-2025.firebaseapp.com',
      'https://js.stripe.com',
      'https://*.js.stripe.com',
      'https://hooks.stripe.com', // The bank's own check (3-D Secure).
    ]);
    expect(rules.get('object-src')).toEqual(["'none'"]);
    expect(rules.get('frame-ancestors')).toEqual(["'none'"]);
  });
});
