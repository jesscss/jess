/* eslint-disable @typescript-eslint/naming-convention -- custom property and variable names */
import { describe, expect, it } from 'vitest';
import { checkUnit, everySheet, exposedVars as allVars, holdRatio, share, unitZero, writeVars, type ExportValues, type StyleTarget, type Vars } from '../src/index.js';

const spec = { keys: { brand: 'brand', gap: 'gap', mix: 'mix-weight', ratio: 'ratio' }, units: { gap: 'px', ratio: '', mix: '%' }, ratios: ['mix'] };
const exposedVars = (s: typeof spec, given: ExportValues): Record<string, string> => allVars(s, given, holdRatio);

/** An inline style that records each write and reads back what it holds, as a browser's does. */
function target(): StyleTarget & { readonly writes: Array<[string, string]>; readonly held: Map<string, string> } {
  const writes: Array<[string, string]> = [];
  const held = new Map<string, string>();
  return {
    writes,
    held,
    style: {
      getPropertyValue: name => held.get(name) ?? '',
      setProperty: (name, value) => {
        writes.push([name, value]);
        held.set(name, value);
      }
    }
  };
}

describe('exposedVars', () => {
  it('maps each key to its --name', () => {
    expect(exposedVars(spec, { brand: '#c00', mix: '25%' })).toEqual({ '--brand': '#c00', '--mix-weight': '0.25' });
  });

  it('holds a % export a CSS form reads as its ratio', () => {
    expect(exposedVars(spec, { mix: '50%' })['--mix-weight']).toBe('0.5');
    expect(exposedVars(spec, { mix: '33.3%' })['--mix-weight']).toBe('0.333');
    expect(exposedVars(spec, { mix: '-.5%' })['--mix-weight']).toBe('-0.005');
  });

  it('takes a value in the unit a CSS form reads, in any case', () => {
    expect(exposedVars(spec, { gap: '12PX', ratio: '1.5e1' })).toEqual({ '--gap': '12PX', '--ratio': '1.5e1' });
  });

  it('rejects a value in another unit than the CSS form reads', () => {
    expect(() => exposedVars(spec, { gap: '1em' })).toThrow('`gap` must be in px here; got `1em`.');
    expect(() => exposedVars(spec, { ratio: '2px' })).toThrow('`ratio` must be a number here; got `2px`.');
    expect(() => exposedVars(spec, { mix: '0.5' })).toThrow('in %');
    expect(() => exposedVars(spec, { gap: 'calc(1px)' })).toThrow();
    expect(() => exposedVars(spec, { gap: '5.px' })).toThrow();
    expect(() => exposedVars(spec, { gap: '1px 2px' })).toThrow();
    expect(() => exposedVars(spec, { gap: '2px,' })).toThrow();
  });

  it('takes any unit CSS reads as one, beyond ASCII', () => {
    expect(exposedVars({ keys: { a: 'a' }, units: { a: 'µm' }, ratios: [] }, { a: '2µm' })).toEqual({ '--a': '2µm' });
  });

  it('holds each value as given with no hold, and checks only the unit with checkUnit', () => {
    expect(allVars(spec, { gap: '1em', mix: '50%' })).toEqual({ '--gap': '1em', '--mix-weight': '50%' });
    expect(allVars(spec, { mix: '50%' }, checkUnit)).toEqual({ '--mix-weight': '50%' });
    expect(() => allVars(spec, { gap: '1em' }, checkUnit)).toThrow('in px');
  });

  it('gives a bare zero the unit CSS math adds it in, and leaves any other value of a loose variable', () => {
    const loose = { keys: { gap: 'gap' }, units: { gap: 'px' }, loose: ['gap'], ratios: [] };
    expect(allVars(loose, { gap: ' 0 ' }, unitZero)).toEqual({ '--gap': '0px' });
    expect(allVars(loose, { gap: '0' }, checkUnit)).toEqual({ '--gap': '0px' });
    expect(allVars(loose, { gap: '1em' }, checkUnit)).toEqual({ '--gap': '1em' });
  });

  it('rejects a key the stylesheet does not expose', () => {
    expect(() => exposedVars(spec, { toString: 'x' })).toThrow('The stylesheet exposes no `toString`.');
  });
});

describe('writeVars', () => {
  const own: Vars = given => exposedVars(spec, given);

  it('sets each changed --name, and skips a value already set', () => {
    const el = target();
    writeVars(own, { brand: '#c00', gap: '4px' }, el);
    writeVars(own, { brand: '#c00', gap: '8px' }, el);
    expect(el.writes).toEqual([['--brand', '#c00'], ['--gap', '4px'], ['--gap', '8px']]);
  });

  it('writes again a value the style no longer holds', () => {
    const el = target();
    writeVars(own, { brand: '#c00' }, el);
    el.held.delete('--brand');
    writeVars(own, { brand: '#c00' }, el);
    expect(el.writes).toEqual([['--brand', '#c00'], ['--brand', '#c00']]);
  });

  it('checks one call\'s values before anything is written', () => {
    const el = target();
    expect(() => {
      writeVars(own, { brand: '#00c', gap: '1em' }, el);
    }).toThrow();
    expect(el.writes).toEqual([]);
  });
});

describe('two stylesheets of one variable', () => {
  const sheet = (property: string, refuses = ''): Vars => (given) => {
    if (given.brand === refuses) {
      throw new TypeError(`${property} takes no ${refuses}`);
    }
    return given.brand === undefined ? {} : { '--brand': given.brand, [property]: `of ${given.brand}` };
  };
  const spec = { keys: { brand: 'brand' }, derived: {} };

  it('computes each one\'s values, whichever is given one, and what one refuses changes nothing', () => {
    const one = share(() => sheet('--one'), spec, 'one');
    const two = share(() => sheet('--two', 'red'), spec, 'two');
    const all = { '--brand': '#fff', '--one': 'of #fff', '--two': 'of #fff' };
    expect(one({ brand: '#fff' })).toEqual(all);
    expect(two({ brand: '#fff' })).toEqual(all);
    expect(everySheet(given => ({ '--brand': given.brand! }), { brand: '#fff' })).toEqual(all);
    const el = target();
    expect(() => writeVars(one, { brand: 'red' }, el)).toThrow('--two takes no red');
    expect(el.writes).toEqual([]);

    /* A hot reload runs the stylesheet again. */
    share(() => sheet('--two-again'), spec, 'two');
    expect(one({ brand: '#fff' })).toEqual({ '--brand': '#fff', '--one': 'of #fff', '--two-again': 'of #fff' });
  });

  it('holds the variable as the stylesheet given it does, where another declares it otherwise', () => {
    const px: Vars = given => ({ '--brand': unitZero({ units: { brand: 'px' } }, 'brand', given.brand!) });
    const raw: Vars = given => ({ '--brand': given.brand! });
    const [one, two] = [share(() => px, spec, 'one'), share(() => raw, spec, 'two')];
    expect(one({ brand: '0' })).toEqual({ '--brand': '0px' });
    expect(two({ brand: '0' })).toEqual({ '--brand': '0' });
  });
});
