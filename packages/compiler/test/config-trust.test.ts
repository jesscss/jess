import { describe, expect, it, vi } from 'vitest';
import * as path from 'node:path';
import { loadsConfigs } from '../src/config.js';

vi.mock('path', async (original) => {
  const real = await original<typeof import('node:path')>();
  return { ...real.win32, default: real.win32 };
});

describe('which folders\' styles.config files run, on Windows', () => {
  it.each([
    ['C:\\proj\\src', 'C:\\proj', true],
    ['C:\\proj\\Node_Modules\\pkg', 'C:\\proj', false],
    [path.win32.resolve('C:\\proj', '/\\host\\share'), 'C:\\proj', false],
    ['\\\\host\\share\\x', '\\\\HOST\\share\\proj', true],
    ['\\\\other\\share\\x', '\\\\host\\share\\proj', false],
    ['\\\\?\\UNC\\host\\share', 'C:\\proj', false],
    ['\\\\?\\UNC\\other\\share', '\\\\?\\UNC\\host\\share\\proj', false],
    ['\\\\?\\UNC\\host\\share', '\\\\host\\share\\proj', true]
  ])('%s, compiling from %s: %s', (dir, entryDir, loads) => {
    expect(loadsConfigs(dir, entryDir)).toBe(loads);
  });
});
