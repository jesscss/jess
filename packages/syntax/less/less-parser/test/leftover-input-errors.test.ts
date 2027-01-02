/*
 * The leftover-input error path.
 *
 * `run()` reports `unconsumedFrom` separately from `ok`, and the two describe
 * different author-facing problems: text left over *after* a complete
 * stylesheet, versus a first token that was never recognised. These tests pin
 * that the parser keeps them apart and localises both.
 */
import { describe, expect, it } from 'vitest';
import { parse, safeParse } from '@jesscss/less-parser';
import { parse as parseWithPositions } from '@jesscss/less-parser/positions';
import type { LessParseError } from '@jesscss/less-parser';
import { sourceSpanOf } from '@jesscss/core/ast';

const AFTER_COMPLETE = '.a { color: red; }\n!broken';
const MALFORMED = '!broken';

/*
 * Matched by `name`, not `instanceof`: the `.` and `./positions` entries are
 * bundled separately and each carries its own copy of the error class, so an
 * identity check would pass for one entry and fail for the other.
 */
function failureOf(source: string, entry: typeof parse = parse): LessParseError {
  try {
    entry(source);
  } catch (error) {
    expect((error as Error).name).toBe('LessParseError');
    return error as LessParseError;
  }
  throw new Error(`Expected ${JSON.stringify(source)} to fail to parse.`);
}

describe('Less leftover-input errors', () => {
  it.each([
    ['offsets-only entry', parse],
    ['line-aware entry', parseWithPositions]
  ])('localises input left over after a complete stylesheet (%s)', (_label, entry) => {
    const failure = failureOf(AFTER_COMPLETE, entry);

    expect(failure.offset).toBe(19);
    expect(failure.line).toBe(2);
    expect(failure.column).toBe(1);
    expect(AFTER_COMPLETE.slice(failure.offset)).toBe('!broken');
    expect(failure.message).toBe('Unexpected Less input after a complete stylesheet.');
    expect(failure.reason).toContain('complete Less stylesheet');
    expect(failure.fix).toBeTruthy();
  });

  it.each([
    ['offsets-only entry', parse],
    ['line-aware entry', parseWithPositions]
  ])('localises a first token that is not Less at all (%s)', (_label, entry) => {
    const failure = failureOf(MALFORMED, entry);

    expect(failure.offset).toBe(0);
    expect(failure.line).toBe(1);
    expect(failure.column).toBe(1);
    expect(failure.message).toBe('Unexpected Less syntax.');
    expect(failure.reason).toContain('start of a Less rule');
    expect(failure.fix).toBeTruthy();
  });

  it.each([
    ['in a rule', '.a {\n  color: red\n  width^: 1px;\n}'],
    ['in a nested rule, after others', '.x { y: z; }\n.a {\n  .b {\n    color: red\n    width^: 1px;\n  }\n}'],
    ['in @media', '@media print {\n  .a {\n    color: red\n    width^: 1px\n  }\n}'],
    ['before a variable', '.a {\n  color: red\n  @b^: 1px;\n}'],
    ['before an interpolated selector', '.a {\n  color: red\n  ^.b-@{n} { c: d; }\n}'],
    ['before an interpolated property', '.a {\n  color: red\n  ^@{p}: 1px;\n}'],
    ['at the furthest of several', '.a {\n  font: bold .t { x: y; }\n  color: red\n  width^: 1px;\n}']
  ])('points at the text after a missing semicolon %s', (_label, marked) => {
    const source = marked.replace('^', '');
    const before = marked.slice(0, marked.indexOf('^')).split('\n');
    for (const entry of [parse, parseWithPositions]) {
      const failure = failureOf(source, entry);
      expect([failure.line, failure.column]).toEqual([before.length, before.at(-1)!.length + 1]);
      expect(failure.message).toBe('The declaration cannot continue here. A `;` may be missing before this.');
      expect(failure.fix).toContain('`;`');
    }
  });

  it.each([
    ['a missing colon', '.a {\n  color: red;\n  ^width 10px;\n}'],
    ['a missing colon in the last line', '.a {\n  color: red;\n  ^width 10px\n}'],
    ['a missing colon in a nested rule', '.x { y: z; }\n.a {\n  .b {\n    ^width 10px;\n  }\n}'],
    ['a missing colon in @media', '@media print {\n  .a {\n    ^width 10px;\n  }\n}'],
    ['a missing colon in a mixin', '.m() {\n  ^width 10px;\n}'],
    ['a missing colon in a detached ruleset', '@d: {\n  ^width 10px;\n};'],
    ['a missing colon in a keyframe', '@keyframes k {\n  to {\n    ^width 10px;\n  }\n}'],
    ['a stray token', '.a {\n  color: red;\n  ^$$$;\n}'],
    ['an extra parenthesis', '.a {\n  width: (1px + 2px)^);\n}'],
    ['a string with no end', '.a {\n  b: ^"abc;\n  c: d;\n}']
  ])('points at %s', (_label, marked) => {
    const source = marked.replace('^', '');
    const before = marked.slice(0, marked.indexOf('^')).split('\n');
    for (const entry of [parse, parseWithPositions]) {
      expect(failureOf(source, entry)).toMatchObject({ line: before.length, column: before.at(-1)!.length + 1, message: 'Unexpected Less syntax.' });
    }
  });

  it.each([
    ['an open parenthesis', '.a {\n  ^.m(1, 2;\n  color: red;\n}', 'Unexpected Less syntax.'],
    ['a missing colon, with a brace missing later', '.a {\n  ^width 10px;\n  .b {\n    c: d;\n}', 'Unexpected Less syntax.'],
    ['a missing brace alone', '.a {\n  .b {\n    color: red;\n}^', 'Missing closing brace.']
  ])('safeParse reports the first problem: %s', (_label, marked, message) => {
    const source = marked.replace('^', '');
    const before = marked.slice(0, marked.indexOf('^')).split('\n');
    expect(safeParse('x.less', source).errors[0]).toMatchObject({ line: before.length, column: before.at(-1)!.length + 1, message });
  });

  it.each(['@foo', '@foo bar', '@foo (bar)', '@page'])('keeps a %s body no declaration reads as text, and does not blame it for a later error', (name) => {
    const body = `${name} {\n  color: red\n  width: 1px;\n}`;
    expect(() => parse(body)).not.toThrow();
    expect(failureOf(`.a {\n${body}\n!broken\n}`)).toMatchObject({ line: 6, column: 1 });
  });

  it('does not claim a complete stylesheet when nothing was parsed', () => {
    /*
     * Leading trivia advances the consumed span without producing a single
     * rule. Claiming "after a complete stylesheet" here would be false — there
     * is no stylesheet — so this is the plain unrecognised-syntax case.
     */
    const source = '\n  !broken';
    const failure = failureOf(source);

    expect(failure.offset).toBe(3);
    expect(failure.line).toBe(2);
    expect(failure.column).toBe(3);
    expect(failure.message).toBe('Unexpected Less syntax.');
  });

  it('does not collapse the two branches into one message', () => {
    const afterComplete = failureOf(AFTER_COMPLETE);
    const malformed = failureOf(MALFORMED);

    expect(afterComplete.message).not.toBe(malformed.message);
    expect(afterComplete.reason).not.toBe(malformed.reason);
    expect(afterComplete.fix).not.toBe(malformed.fix);
  });

  it('reaches the leftover branch through an over-closed nested block', () => {
    const source = '.a { .b { color: red; } } }\n.c { color: blue; }';
    const failure = failureOf(source);

    expect(source[failure.offset]).toBe('}');
    expect(failure.line).toBe(1);
    expect(failure.column).toBe(27);
    expect(failure.message).toBe('Unexpected Less input after a complete stylesheet.');
  });

  it('spans the whole source on a valid parse', () => {
    /*
     * `many()` succeeds on zero matches, so `ok` alone proves nothing about
     * coverage — assert the document span reaches the end of the source.
     */
    const source = '.a { color: red; }';

    expect(sourceSpanOf(parse(source))).toEqual({ start: 0, end: source.length });
  });

  it('counts trailing trivia as consumed rather than left over', () => {
    /*
     * Appending garbage is the coverage proof: the reported offset lands after
     * the trivia, so the trivia was consumed and not merely skipped over.
     */
    for (const source of ['.a { color: red; }\n', '.a { color: red; }   ', '.a { color: red; } /* t */']) {
      expect(() => parse(source)).not.toThrow();

      const failure = failureOf(`${source}!broken`);

      expect(failure.offset).toBe(source.length);
      expect(failure.message).toBe('Unexpected Less input after a complete stylesheet.');
    }
  });
});

describe('mistakes with an error of their own', () => {
  it.each([
    ['.a { color: #ab123; }', 12, '"#ab123" is not a color.'],
    ['@c: #ab123;', 4, '"#ab123" is not a color.'],
    ['.a { b: 1px, #1234567 }', 13, '"#1234567" is not a color.'],
    ['.a { w: calc(1px +2px); }', 17, 'A space is missing after "+".'],
    ['.a { w: calc(100% -@g); }', 18, 'A space is missing after "-".']
  ])('%s', (source, offset, message) => {
    expect(failureOf(source)).toMatchObject({ offset, message });
  });

  it.each([
    '.a { color: #abc; b: #abcd #aabbcc #aabbccdd; }',
    '.a { #ab123 { c: d; } } #ab123 { c: d; }',
    '.a { margin: 1px -2px; w: calc(1px + 2px); x: (1px -2px); }'
  ])('leaves %s alone', (source) => {
    expect(() => parse(source)).not.toThrow();
  });
});
