import { mapMaybe, type MaybePromise } from '@jesscss/awaitable-pipe';
import { derivedName, exporting, exportNotWritten, lone, markArgument, readsOf, recordDefaults, type ExportInput, type ExportLane, type ExportState, type ExportText, type TextPart } from './export-reads.js';
import { writeCall } from './evaluator.js';
import { emitValue, isValueGroupArray, sepGlue, type EvalValue, type ValueGroup } from './value-eval.js';
import { makeAny, makeKeyword, makeList, makeUrlValue } from './value-factory.js';
import { quotedBytes } from './value-operate.js';

/** How the text is written: in a string's `quote`, in a `url()`, or as the `lone` value of a template. */
interface Written {
  readonly quote?: string | undefined;
  readonly url?: true;
  readonly lone?: boolean;
}

/** One piece of the text a page puts together again, and its text at compile time. */
interface Piece {
  readonly part: TextPart;
  readonly text: string;
}

const UNFOLLOWED = 'inside text the runtime cannot put together again';
const REWRITTEN = 'in an address `rootpath`, `rewriteUrls` or `urlArgs` changes, which the runtime cannot do';

/**
 * Text a stylesheet builds from exposed variables ([A4]): a string, a `url()` or
 * a value with `@{x}` in it. `read` evaluates it over their compile-time values,
 * and reports what a template spliced. When one is an exposed variable the text
 * is `var(--<export>-text, <the text>)`, with a recipe that puts it together
 * again ({@link ExportText}). As an input of a computed call or of another text
 * it is that one's argument, as an inner call is (`exportCall`).
 */
export function exportText<F, T>(e: ExportLane<F>, node: object, template: T, { quote, url, lone: isLone }: Written, read: (template: T) => MaybePromise<EvalValue>): MaybePromise<EvalValue> {
  const x = exporting(e.s.exports);
  const { checks } = e;
  if (x === undefined || (checks === undefined && x.inputs === undefined)) {
    return read(template);
  }
  const outer = x.inputs;
  const argument = outer === undefined && checks === 'argument' ? x.argument : undefined;
  const text = following(x, () => read(template));
  return mapMaybe(text.value, (result) => {
    const { inputs } = text;
    const reads = readsOf(inputs);
    const name = reads[0]?.name ?? text.followed;
    if (name === undefined) {
      return result;
    }

    /* A lone `@{x}` is the value of `@x`, unless that is a string, whose quotes it drops. */
    if (isLone === true && outer === undefined && !inputs.some(input => isString(input.value))) {
      return read(template);
    }
    const css = typeof result === 'string' ? result : emitValue(result);

    /* `url(@x)` splices no template: its one value is the last read. */
    const { content, made } = text.made.length > 0 || url !== true || inputs.length === 0
      ? text
      : lastRead(inputs.at(-1)!);
    const inner = quote === undefined ? content : quotedBytes(content, quote);
    if (made.map(piece => piece.text).join('') !== content || inputs.length === 0 || !holdsEach(inputs, made)) {
      exportNotWritten(node, `@${name}`, name, e, UNFOLLOWED);
    }
    if (css !== (url === true ? `url(${inner})` : inner)) {
      exportNotWritten(node, `@${name}`, name, e, url === true ? REWRITTEN : UNFOLLOWED);
    }
    const parts = made.map(({ part }) => part);
    const joined: ExportText = { join: merged(parts), ...quote === undefined ? {} : { quote } };
    const recipe: ExportText = url === true ? { join: merged(['url(', ...quote === undefined ? parts : [joined], ')']) } : joined;
    if (outer !== undefined) {
      const held: ValueGroup = url === true ? makeUrlValue(css) : typeof result === 'string' ? makeAny(result) : result;
      outer.push({ recipe, value: held, reads });
      return held;
    }
    recordDefaults(x.runtime, reads);
    markArgument(argument);
    return writeCall('var', makeList([makeKeyword(derivedName(x.runtime, recipe, url === true ? 'url' : 'text', e)), makeKeyword(css)], ','), e.modes);
  });
}

/** `read` over the exports' compile-time values: what it gave, each input it read, and what its template spliced. */
function following<F>(x: ExportState<F>, read: () => MaybePromise<EvalValue>) {
  const { inputs, knownReads, followed, followsMath, spliced } = x;
  const text = { value: '' as MaybePromise<EvalValue>, inputs: new Array<ExportInput>(), followed, made: new Array<Piece>(), content: '' };
  x.inputs = text.inputs;
  x.followsMath = true;
  x.knownReads = true;
  x.followed = undefined;
  x.spliced = (content, parts, values, splice) => {
    text.content = content;
    text.made = parts.flatMap((part, index) => 'lit' in part ? [{ part: part.lit, text: part.lit }] : pieceOf(values[index]!, part.unquote, text.inputs, splice));
    return content;
  };
  try {
    text.value = read();
  } finally {
    text.followed = x.followed;
    x.inputs = inputs;
    x.followsMath = followsMath;
    x.knownReads = knownReads;
    x.followed = followed;
    x.spliced = spliced;
  }
  return text;
}

const isString = (v: ValueGroup): boolean => {
  const value = lone(v);
  return !isValueGroupArray(value) && value.type === 'Quoted';
};

/** Whether the value of each input is a piece's: an export of an export is read as both, with one value. */
function holdsEach(inputs: readonly ExportInput[], made: readonly Piece[]): boolean {
  const recipes = new Set(made.map(({ part }) => typeof part === 'string' ? undefined : 'unquote' in part ? part.unquote : part));
  const held = new Set(inputs.filter(input => recipes.has(input.recipe)).map(input => input.value));
  return inputs.every(input => held.has(input.value));
}

/** The text of `url(@x)`: the value read. */
function lastRead({ recipe, value }: ExportInput): { content: string; made: Piece[] } {
  const content = emitValue(value);
  return { content, made: [{ part: recipe, text: content }] };
}

/** The pieces of one spliced value: what it reads, each item of a list that reads one, or the text it is. */
function pieceOf(value: EvalValue, unquote: boolean, inputs: readonly ExportInput[], splice: (value: EvalValue) => string): Piece[] {
  if (typeof value === 'string') {
    return [{ part: value, text: value }];
  }
  const single = lone(value);
  const input = inputs.filter(each => each.value === single).at(-1);
  const text = unquote && !isValueGroupArray(single) && single.type === 'Quoted' ? single.value : splice(value);
  if (input !== undefined) {
    return [{ part: unquote ? { unquote: input.recipe } : input.recipe, text }];
  }
  const items = isValueGroupArray(value) ? value : value.type === 'List' ? value.value : [];
  const pieces = items.map(item => pieceOf(item, false, inputs, splice));
  if (!pieces.some(each => each.some(({ part }) => typeof part !== 'string'))) {
    return [{ part: text, text }];
  }
  const glue = isValueGroupArray(value) || value.type !== 'List' ? ' ' : sepGlue(value.sep);
  return pieces.flatMap((each, index) => index === 0 ? each : [{ part: glue, text: glue }, ...each]);
}

/** The parts, adjacent texts as one. */
function merged(parts: readonly TextPart[]): TextPart[] {
  const all: TextPart[] = [];
  for (const part of parts) {
    const last = all.at(-1);
    if (typeof part === 'string' && typeof last === 'string') {
      all[all.length - 1] = last + part;
    } else if (part !== '') {
      all.push(part);
    }
  }
  return all;
}
