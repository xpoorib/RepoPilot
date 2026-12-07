/**
 * Single import point for the analysis engine. Keeping this indirection means
 * route handlers never import the engine directly and tests can stub it.
 */
export {
  analyzeProject,
  computeImpact,
  shortestPath,
  buildAdjacency,
  generateDocumentation,
  RULES,
  LANGUAGES,
  DEFAULT_IGNORES,
  treeSitterAvailable,
  CancelledError,
} from '@repopilot/analyzer';

export type {
  AnalysisReport,
  AnalysisOptions,
  FileAnalysis,
  Finding,
  DependencyEdge,
  ImpactResult,
  DocumentationBundle,
  RuleDefinition,
} from '@repopilot/analyzer';

export const BUILTIN_PROFILE_RULES = RULES_LIST;
import { RULES as RULES_LIST } from '@repopilot/analyzer';
