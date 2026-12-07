/** Client-side mirrors of the server/analyzer data model. */

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type FindingConfidence = 'confirmed' | 'heuristic';
export type DetectionConfidence = 'confirmed' | 'likely';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SourceFile {
  path: string;
  size: number;
  language: string;
  kind: 'code' | 'config' | 'docs' | 'test' | 'style' | 'asset' | 'other';
  lines: number;
  nonBlankLines: number;
  isEntryPoint: boolean;
  isTest: boolean;
  hash: string;
}

export interface ImportRecord {
  specifier: string;
  resolved: string | null;
  symbols: string[];
  kind: 'static' | 'dynamic' | 'require' | 'type-only' | 're-export';
  isExternal: boolean;
  line: number;
}

export interface ExportRecord {
  name: string;
  kind: 'named' | 'default' | 're-export';
  line: number;
}

export interface FileAnalysis {
  path: string;
  language: string;
  imports: ImportRecord[];
  exports: ExportRecord[];
  complexity: number;
  maxNesting: number;
  functionCount: number;
  commentLines: number;
  hasDocComment: boolean;
  parseErrors: number;
  parser: 'tree-sitter' | 'heuristic';
  loc: number;
  sloc: number;
}

export interface DependencyEdge {
  from: string;
  to: string;
  specifier: string;
  symbols: string[];
  kind: ImportRecord['kind'];
  isTestSource: boolean;
}

export interface CircularDependency {
  cycle: string[];
  length: number;
}

export interface GraphStats {
  nodes: number;
  edges: number;
  externalModules: string[];
  externalEdgeCount: number;
  inDegree: Record<string, number>;
  outDegree: Record<string, number>;
  roots: string[];
  leaves: string[];
  hubs: Array<{ path: string; inDegree: number; outDegree: number; score: number }>;
  likelyUnused: string[];
}

export interface Finding {
  id: string;
  rule: string;
  title: string;
  description: string;
  severity: Severity;
  confidence: FindingConfidence;
  file: string;
  line?: number;
  endLine?: number;
  relatedFiles?: string[];
  metric?: number;
  suggestion?: string;
}

export interface ModuleSummary {
  path: string;
  files: number;
  lines: number;
  complexity: number;
  imports: number;
  importedBy: number;
  dir: string;
}

export interface EntryPoint {
  path: string;
  reason: 'package-main' | 'conventional' | 'shebang' | 'index-barrel' | 'framework-route' | 'cmd';
  confidence: DetectionConfidence;
}

export interface ArchitectureNode {
  id: string;
  label: string;
  kind: 'entry' | 'module' | 'dir';
  files: number;
  lines: number;
}

export interface ArchitectureEdge {
  from: string;
  to: string;
  weight: number;
}

export interface ArchitectureModel {
  folders: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] };
  modules: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] };
  entryPoints: EntryPoint[];
  mermaid: { folderGraph: string; moduleGraph: string; entryPointMap: string };
}

export interface ProjectMeta {
  name: string;
  primaryLanguage: string | null;
  languages: Array<{ id: string; label: string; files: number; bytes: number; color: string }>;
  frameworks: Array<{ id: string; label: string; confidence: DetectionConfidence; evidence: string[] }>;
  packageManager: string | null;
  scriptCommands: Array<{ name: string; command: string; source: string }>;
  totalFiles: number;
  analyzedFiles: number;
  skippedFiles: number;
  totalBytes: number;
  totalLines: number;
  codeLines: number;
  commentLines: number;
  blankLines: number;
  hasTests: boolean;
  testFileCount: number;
  hasCI: boolean;
  hasDocker: boolean;
  hasLockfile: boolean;
  readme: string | null;
  license: string | null;
  dependencies: Array<{ name: string; version: string; type: 'runtime' | 'dev' | 'peer'; source: string }>;
  devDependencies: Array<{ name: string; version: string; type: 'runtime' | 'dev' | 'peer'; source: string }>;
}

export interface QualitySummary {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  bySeverity: Record<Severity, number>;
  byConfidence: Record<FindingConfidence, number>;
  rulesRun: number;
}

export interface AnalysisReport {
  version: 1;
  project: ProjectMeta;
  files: SourceFile[];
  fileAnalyses: FileAnalysis[];
  edges: DependencyEdge[];
  graph: GraphStats;
  cycles: CircularDependency[];
  findings: Finding[];
  quality: QualitySummary;
  modules: ModuleSummary[];
  architecture: ArchitectureModel;
  warnings: string[];
  timings: { readMs: number; parseMs: number; graphMs: number; rulesMs: number; totalMs: number };
}

export interface ProjectSettings {
  ignore: string[];
  maxFileSizeBytes: number;
  includeAssets: boolean;
  disabledRules: string[];
  profile: string;
}

export interface Project {
  id: string;
  name: string;
  sourceType: 'zip' | 'github' | 'folder';
  sourceRef: string;
  gitUrl: string | null;
  defaultBranch: string | null;
  createdAt: string;
  updatedAt: string;
  settings: ProjectSettings;
  lastAnalysisId: string | null;
  fileCount: number;
  primaryLanguage: string | null;
  snapshot: { files: number; bytes: number; createdAt: string } | null;
  lastAnalysis: { id: string; status: JobStatus; qualityScore: number | null; findings: number; finishedAt: string | null; createdAt: string } | null;
}

export interface AnalysisSummary {
  id: string;
  projectId: string;
  projectName?: string;
  status: JobStatus;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  filesAnalyzed: number;
  findingsCount: number;
  qualityScore: number | null;
  profile: string;
  incremental: boolean;
  error: string | null;
  summary: {
    quality: QualitySummary;
    project: string;
    primaryLanguage: string | null;
    frameworks: string[];
    cycles: number;
    topFindings: Array<{ title: string; severity: Severity; file: string }>;
  } | null;
}

export interface JobProgress {
  analysisId: string;
  projectId: string;
  phase: string;
  processed: number;
  total: number;
  currentFile?: string;
  status: JobStatus;
  message?: string;
}

export interface ImpactFactor {
  label: string;
  detail: string;
  weight: number;
}

export interface ImpactResult {
  target: string;
  directDependents: string[];
  indirectDependents: string[];
  directDependencies: string[];
  transitiveDependencies: string[];
  relatedModules: string[];
  riskScore: number;
  riskLevel: 'low' | 'moderate' | 'high' | 'critical';
  factors: ImpactFactor[];
}

export interface ImpactResponse {
  impact: ImpactResult;
  findings: Finding[];
  chains: Array<{ from: string; path: string[] | null }>;
  entryPoints: string[];
}

export interface AnalysisProfile {
  id: string;
  name: string;
  description: string;
  disabledRules: string[];
  ignore: string[];
}

export interface RuleDefinition {
  id: string;
  title: string;
  description: string;
  category: 'structure' | 'dependencies' | 'maintainability' | 'documentation' | 'security' | 'testing';
}

export interface LanguageDefinition {
  id: string;
  label: string;
  extensions: string[];
  color: string;
}

export interface MetaInfo {
  version: string;
  rules: RuleDefinition[];
  languages: LanguageDefinition[];
  defaultIgnores: string[];
  profiles: AnalysisProfile[];
  github: { oauthEnabled: boolean; clientIdConfigured: boolean; scopes: string[] };
  import: { folderImportEnabled: boolean; allowedRoots: string[]; maxZipBytes: number; maxFileBytes: number };
  capabilities: { parsedLanguages: string[]; resolvableImports: string[]; analysis: string };
}

export interface DocumentationBundle {
  readme: string;
  architecture: string;
  modules: string;
  dependencies: string;
  onboarding: string;
  jsonReport: string;
}

export interface AnalysisResponse {
  analysis: AnalysisSummary;
  progress: JobProgress | null;
  report: AnalysisReport | null;
}
