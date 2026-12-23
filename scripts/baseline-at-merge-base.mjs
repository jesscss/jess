import { execFileSync } from 'node:child_process';

/**
 * A committed JSON baseline as the base branch has it: `{ commit, baseline }`,
 * with `baseline` null when the base has no such file. Throws, with the reason
 * as the message, when the ref or the file cannot be read, so a shrink-only
 * gate fails instead of skipping.
 */
export function baselineAtMergeBase(root, ref, path) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let commit;
  try {
    commit = git('rev-parse', '--verify', `${ref}^{commit}`);
  } catch {
    throw new Error('not a commit here; fetch it first.');
  }

  /* A shallow PR checkout has no merge base, but its HEAD merges the base tip, so the tip is the right comparison. */
  try {
    commit = git('merge-base', 'HEAD', commit);
  } catch { /* shallow: keep the tip */ }
  try {
    /* `ls-tree` lists nothing for an absent path and fails on a broken object: only an empty answer means "no baseline yet". */
    return { commit, baseline: git('ls-tree', commit, '--', path) === '' ? null : JSON.parse(git('show', `${commit}:${path}`)) };
  } catch (error) {
    throw new Error(`reading the baseline at ${commit.slice(0, 9)} failed (${error.message.split('\n')[0]}).`);
  }
}
