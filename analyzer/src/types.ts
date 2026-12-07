/** Shared analysis data model. Kept serialisable so it can be stored in SQLite. */

export interface SourceFile {
  /** Repo-relative POSIX path. */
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
  /** Raw module specifier as written in source. */
  specifier: string;
  /** Resolved repo-relative path, when the specifier points inside the project. */
  resolved: string | null;
  /** Imported symbol names (default/named/namespace). Empty for side-effect imports. */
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
  /** 0..100 heuristic complexity score. */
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
  /** True when the importing file is test code. Test-only edges shape "unused" heuristics. */
  isTestSource: boolean;
}

export interface CircularDependency {
  /** File paths sorted in traversal order. */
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
  /** Files nothing imports (excluding entry points). */
  roots: string[];
  /** Files that import nothing inside the project. */
  leaves: string[];
  hubs: Array<{ path: string; inDegree: number; outDegree: number; score: number }>;
  /** Heuristic: internal modules with no inbound edges. */
  likelyUnused: string[];
}

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type FindingConfidence = 'confirmed' | 'heuristic';
/** Detection strength for framework / entry-point identification. */
export type DetectionConfidence = 'confirmed' | 'likely';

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
  /** Folder-level graph (depth limited). */
  folders: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] };
  /** Top-level module groups. */
  modules: { nodes: ArchitectureNode[]; edges: ArchitectureEdge[] };
  entryPoints: EntryPoint[];
  mermaid: {
    folderGraph: string;
    moduleGraph: string;
    entryPointMap: string;
  };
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
  /** Non-fatal problems encountered while reading/analysing files. */
  warnings: string[];
  timings: { readMs: number; parseMs: number; graphMs: number; rulesMs: number; totalMs: number };
}

export interface AnalysisOptions {
  ignore: string[];
  includeAssets: boolean;
  maxFileSizeBytes: number;
  fullScan: boolean;
  rules: { disabled: string[] };
  /** Repository-relative paths known to be unchanged since previous analysis. */
  unchangedPaths?: string[];
  /** Previous per-file analyses, used for incremental runs. */
  previous?: {
    fileAnalyses: FileAnalysis[];
    edges: DependencyEdge[];
  };
}

export interface RawFile {
  path: string;
  content: string;
  size: number;
}
