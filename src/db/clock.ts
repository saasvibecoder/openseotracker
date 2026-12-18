/** Monotonic-ish clock helpers. All DB timestamps are unix epoch seconds. */

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
