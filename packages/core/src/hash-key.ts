/**
 * A short key for `text`: `length` characters of `0-9a-z`, at most six. The same
 * text gives the same key on every machine and in every run (32-bit FNV-1a over
 * its code units, with a final mix so the few characters kept depend on every
 * bit). It names things; it does not protect them.
 */
export function hashKey(text: string, length: number): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash ^= hash >>> 13;
  return (hash >>> 0).toString(36).padStart(length, '0').slice(-length);
}
