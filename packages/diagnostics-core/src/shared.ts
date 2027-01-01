/*
 * What the lint CLI and the language service share beside the public root
 * entry: internal to these packages, not API.
 */
export { ATRULE_TYPES, cstChildrenOf, hasDescendantOfType, isCstNode, isWhitespaceOnly } from './cst-node.js';
export {
  hasQualifier,
  parsePatternOption,
  parseSpecificity,
  suppressedByOptions,
  type DiagnosticOptions,
  type SpecificityTuple
} from './rule-options.js';
