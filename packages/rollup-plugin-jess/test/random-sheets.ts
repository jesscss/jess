import type { Values } from './page.js';

/**
 * Random stylesheets over exposed variables, some built from others: what the
 * page holds after any `set()` has to be what a compile of those values writes.
 */
export type Kind = 'color' | 'length' | 'percent' | 'number' | 'word' | 'text';

export interface Sheet {
  /** The exposed variables, each with its own value, which may read those before it. */
  readonly values: Values;
  readonly body: string;

  /** The body's declarations among the stylesheets of one page, one to three of them. */
  readonly bodies: readonly string[];

  /** By variable declared with a unit, what a bare `0` given for it is. */
  readonly zeros: Values;

  /** What is given in turn, each on the root or on an element in it. */
  readonly steps: ReadonlyArray<{ readonly given: Values; readonly child: boolean }>;
}

/** mulberry32: the same sheet for the same seed. */
function randomOf(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KINDS: readonly Kind[] = ['color', 'length', 'percent', 'number', 'word', 'text'];

/** `own`: calls the functions of `own.js` too, as `@own`. */
export function sheet(seed: number, own = false): Sheet {
  const random = randomOf(seed);
  const below = (n: number): number => Math.floor(random() * n);
  const pick = <T>(from: readonly T[]): T => from[below(from.length)]!;
  const variables: Array<{ readonly name: string; readonly kind: Kind }> = [];
  const mixins: string[] = [];
  let ids = 0;

  const literal = (kind: Kind): string => {
    switch (kind) {
      case 'color': return pick(['#c00', '#0c0', '#123456', '#fff', '#000', '#8899aa', '#f0f', '#336699', '#ffcc00']);
      case 'length': return pick(['1px', '4px', '9px', '2.5px', '12px', '-3px', '0px']);
      case 'percent': return pick(['10%', '40%', '55.5%', '100%', '5%', '0%']);
      case 'number': return pick(['1', '2', '3', '0.5', '7', '0', '-2']);
      case 'word': return pick(['dark', 'light', 'on', 'off', 'true', 'none']);
      case 'text': return pick(['"home"', '"a b"', '"x"', '\'q\'', '"dark"']);
    }
  };
  const read = (kind: Kind): string => {
    const found = variables.filter(each => each.kind === kind);
    return found.length === 0 ? literal(kind) : `@${pick(found).name}`;
  };
  const any = (depth: number): string => value(pick(KINDS), depth);

  const compared = (depth: number): string => {
    switch (below(own ? 12 : 10)) {
      case 10: return `(@own.isBig(${value('length', depth)}))`;
      case 11: return `(@own.kind(${any(depth)}) = Dimension)`;
      case 0: return `(${value('number', depth)} > ${value('number', 0)})`;
      case 1: return `(${value('length', depth)} >= ${value('length', 0)})`;
      case 2: return `(${read('word')} = ${literal('word')})`;
      case 3: return `(${value('color', depth)} = ${literal('color')})`;
      case 4: return `(${value('percent', depth)} < ${value('percent', 0)})`;
      case 5: return `(@less.${pick(['iscolor', 'isnumber', 'ispixel', 'isstring', 'iskeyword', 'ispercentage'])}(${any(depth)}))`;
      case 6: return `(${read('text')} = ${literal('text')})`;
      case 7: return `(${compared(0)} and ${compared(0)})`;
      case 8: return `(${compared(0)} or ${compared(0)})`;
      default: return `(not ${compared(0)})`;
    }
  };

  /** A call of an author's own function (`own.js`) whose result is of `kind`. */
  const ownCall = (kind: Kind, depth: number): string => {
    const of = (of: Kind): string => value(of, depth);
    const same = (): string => pick([`@own.same(${of(kind)})`, `@own.item(${of(kind)} ${any(depth)}, 0)`]);
    switch (kind) {
      case 'color': return pick([() => `@own.inverted(${of('color')})`, () => `@own.hex(${of('color')})`, same])();
      case 'length': return pick([() => `@own.double(${of('length')})`, () => `@own.scale(${of('length')}, ${of('number')})`, () => `@own.larger(${of('length')}, ${of('length')})`, same])();
      case 'percent': return pick([() => `@own.double(${of('percent')})`, same])();
      case 'number': return pick([() => `@own.halved(${any(depth)})`, () => `@own.red(${of('color')})`, () => `@own.count(${any(depth)} ${any(depth)})`, same])();
      case 'word': return pick([() => `@own.kind(${any(depth)})`, () => `@own.word(${of('word')})`, () => `@own.isBig(${of('number')})`, same])();
      case 'text': return pick([() => `@own.shout(${of('text')})`, same])();
    }
  };

  /** An expression of `kind`, `depth` steps deep. */
  const value = (kind: Kind, depth: number): string => {
    if (depth <= 0 || random() < 0.2) {
      return random() < 0.8 ? read(kind) : literal(kind);
    }
    const inner = depth - 1;
    if (random() < 0.12) {
      return `@less.if(${compared(inner)}, ${value(kind, inner)}, ${value(kind, inner)})`;
    }
    if (random() < 0.06) {
      return `@less.extract(${value(kind, inner)} ${any(inner)}, 1)`;
    }
    const of = (of: Kind): string => value(of, inner);
    if (own && random() < 0.4) {
      return ownCall(kind, inner);
    }
    switch (kind) {
      case 'color': return pick([
        () => `@less.${pick(['darken', 'lighten', 'saturate', 'desaturate', 'fade', 'tint', 'shade'])}(${of('color')}, ${of('percent')})`,
        () => `@less.mix(${of('color')}, ${of('color')}, ${random() < 0.5 ? literal('percent') : `@less.lightness(${of('color')})`})`,
        () => `@less.spin(${of('color')}, ${of('number')})`,
        () => `@less.${pick(['multiply', 'screen', 'average', 'difference'])}(${of('color')}, ${of('color')})`,
        () => `@less.contrast(${of('color')}, ${of('color')}, ${of('color')})`,
        () => `(${of('color')} + #111)`
      ])();
      case 'length': return pick([
        () => `(${of('length')} ${pick(['+', '-'])} ${of('length')})`,
        () => `(${of('length')} * ${of('number')})`,
        () => `(${of('length')} + ${literal('number')})`,
        () => `@less.${pick(['ceil', 'floor', 'round'])}(${of('length')})`,
        () => `@less.unit(${of('number')}, px)`,
        () => `@less.mod(${of('length')}, 5px)`,
        () => `(0 - ${read('length')})`
      ])();
      case 'percent': return pick([
        () => `@less.${pick(['lightness', 'saturation', 'luma'])}(${of('color')})`,
        () => `@less.percentage(${of('number')})`,
        () => `(${of('percent')} ${pick(['*', '/'])} 2)`,
        () => `(${of('percent')} + ${of('percent')})`
      ])();
      case 'number': return pick([
        () => `@less.unit(${of('length')})`,
        () => `@less.length(${any(inner)} ${any(inner)})`,
        () => `(${of('number')} ${pick(['+', '-', '*'])} ${of('number')})`,
        () => `@less.alpha(${of('color')})`,
        () => `@less.round(${of('number')}, 1)`
      ])();
      case 'word': return pick([
        () => read('word'),
        () => `~"${literal('word')}-@{${local(of('number'))}}"`,
        () => `@less.e(${of('text')})`
      ])();
      case 'text': return pick([
        () => `"in @{${local(any(inner))}}"`,
        () => `"@{${local(any(inner))}} and @{${local(any(inner))}}"`,
        () => `@less.string-format("%d of %a", ${any(inner)}, ${any(inner)})`,
        () => `@less.replace(${of('text')}, "a", "z")`
      ])();
    }
  };

  /** A variable of the sheet's own that holds `held`. */
  const locals: string[] = [];
  const local = (held: string): string => {
    const name = `l${ids++}`;
    locals.push(`@${name}: ${held};`);
    return name;
  };

  const count = 3 + below(4);
  const values: Record<string, string> = {};
  const inline = (kind: Kind): string => {
    /* An exposed variable's own value reads no local, which a later declaration would be. */
    for (;;) {
      const before = locals.length;
      const made = value(kind, 1 + below(3));
      if (locals.length === before) {
        return made;
      }
      locals.length = before;
    }
  };
  for (let i = 0; i < count; i++) {
    const kind = i < 2 ? pick(['color', 'length'] as const) : pick(KINDS);
    const name = `v${i}`;
    values[name] = i === 0 || random() < 0.4 ? literal(kind) : inline(kind);
    variables.push({ name, kind });
  }

  const lines: string[] = [];
  const declarations = 3 + below(4);
  for (let i = 0; i < declarations; i++) {
    const kind = pick(KINDS);
    const made = value(kind, 1 + below(3));
    const id = ids++;
    lines.push(pick([
      () => `p${i}: ${made};`,
      () => `p${i}: ${made};`,
      () => `p${i}: ${made} ${any(1)}, ${any(1)};`,
      () => `p${i}: @${local(made)};`,
      () => `p${i}: foo(${made}, ${any(1)});`,
      () => `background: url("${literal('word')}/@{${local(made)}}.png");`,
      () => {
        mixins.push(`.m${id}(@p; @q: @p) { p${i}: ${pick(['@p', '@q', `@less.if((@p = @q), @q, ${literal(kind)})`])}; }`);
        return `.m${id}(${made});`;
      },
      () => {
        mixins.push(`.m${id}(@rest...) { p${i}: ${pick(['@rest', '@less.length(@rest)', '@less.extract(@rest, 1)'])}; }`);
        return `.m${id}(${made}; ${any(1)});`;
      },
      () => {
        mixins.push(`@map${id}: { k: ${made}; }`);
        return `p${i}: @map${id}[k];`;
      },
      () => {
        mixins.push(`.r${id}(@p) { @r: @p; }`);
        return `p${i}: .r${id}(${made})[@r];`;
      },
      () => {
        mixins.push(`@list${id}: ${any(0)}, ${literal(kind)};`);
        return `@less.each(@list${id}, { p${i}-@{index}: @value; });`;
      }
    ])());
  }

  const steps = Array.from({ length: 2 + below(3) }, (_each, i) => {
    const given = Object.fromEntries(variables.filter(() => random() < 0.45).map(({ name, kind }) => [name, (kind === 'length' || kind === 'percent') && random() < 0.1 ? '0' : literal(kind)]));
    return { given: Object.keys(given).length === 0 ? { v0: literal(variables[0]!.kind) } : given, child: i > 0 && random() < 0.4 };
  });

  /* A root's `set()` cannot reach a value set on an element in it, so each element is given its own last. */
  const bodyOf = (some: readonly string[]): string => `${[...locals, ...mixins].join('\n')}\n.a {\n  ${some.join('\n  ')}\n}`;
  const among = 1 + seed % 3;
  return { values, body: bodyOf(lines), bodies: Array.from({ length: among }, (_each, i) => bodyOf(lines.filter((_line, at) => at % among === i))), zeros: Object.fromEntries(variables.flatMap(({ name, kind }) => kind === 'length' ? [[name, '0px']] : kind === 'percent' ? [[name, '0%']] : [])), steps: [...steps.filter(each => !each.child), ...steps.filter(each => each.child)] };
}
