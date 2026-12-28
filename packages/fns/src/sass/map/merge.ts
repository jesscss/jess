/**
 * Sass map.merge() function
 *
 * Merges two maps together.
 *
 * @example
 * map.merge((a: 1), (b: 2)) // (a: 1, b: 2)
 */
import { CollectionOverlay, collection, define, checkCollection } from '@jesscss/core/value';

const merge = define(
  'merge',
  {
    params: [
      { name: 'map1', type: 'Collection', check: checkCollection },
      { name: 'map2', type: 'Collection', check: checkCollection }
    ] as const,
    body: (map1, map2) => {
      const entries = new CollectionOverlay<(typeof map1.entries)[number]>();
      for (const entry of map1.entries) {
        entries.set(entry.key, entry);
      }
      for (const entry of map2.entries) {
        entries.set(entry.key, entry);
      }
      return collection(entries.items);
    }
  }
);

export default merge;
