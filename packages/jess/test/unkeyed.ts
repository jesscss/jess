/**
 * Generated names in `text` without their stylesheet's and recipe's keys
 * (`--brand-lightness-ngjp5-13wg` is `--brand-lightness`), for a test of
 * what a property holds. `less-expose-if.test.ts` tests the keys.
 */
export const unkeyed = (text: string): string => text.replace(/(--[\w-]+)-[0-9a-z]{5}-[0-9a-z]{4}(?=[,"]|$)/g, '$1');

/** {@link unkeyed} for a compile's runtime data or the properties a runtime sets. */
export const unkeyedNames = (named: unknown): unknown => named === undefined ? undefined : JSON.parse(unkeyed(JSON.stringify(named)));
