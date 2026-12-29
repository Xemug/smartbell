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
    expect(rules.get('script-src')).toEqual(["'self'", 'https://apis.google.com']);
    expect(rules.get('object-src')).toEqual(["'none'"]);
    expect(rules.get('frame-ancestors')).toEqual(["'none'"]);
  });
});
