import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useProjectOutlet } from './AnalysisGate';
import { api } from '../lib/api';
import { useDebounced } from '../hooks/useWorkspace';
import { basename, cx, fileIcon, formatBytes, formatNumber, languageColor } from '../lib/utils';
import { Badge, CopyButton, EmptyState, Spinner } from '../components/primitives';
import type { SourceFile } from '../lib/types';
import { Icon } from '../components/AppShell';

interface TreeNode {
  name: string;
  path: string;
  kind: 'dir' | 'file';
  children?: TreeNode[];
  file?: SourceFile;
  size: number;
}

function buildTree(files: SourceFile[]): TreeNode {
  const root: TreeNode = { name: '', path: '', kind: 'dir', children: [], size: 0 };
  for (const file of files) {
    const parts = file.path.split('/');
    let node = root;
    node.size += file.size;
    parts.forEach((part, index) => {
      const isLeaf = index === parts.length - 1;
      const childPath = parts.slice(0, index + 1).join('/');
      node.children = node.children ?? [];
      let child = node.children.find((c) => c.name === part && c.kind === (isLeaf ? 'file' : 'dir'));
      if (!child) {
        child = isLeaf ? { name: part, path: childPath, kind: 'file', size: file.size, file } : { name: part, path: childPath, kind: 'dir', children: [], size: 0 };
        node.children.push(child);
      }
      if (!isLeaf) {
        child.size += file.size;
        node = child;
      }
    });
  }
  const sort = (node: TreeNode) => {
    node.children?.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'dir' ? -1 : 1));
    node.children?.forEach(sort);
  };
  sort(root);
  return root;
}

function TreeRow({
  node,
  depth,
  expanded,
  toggle,
  selected,
  onSelect,
  filter,
}: {
  node: TreeNode;
  depth: number;
  expanded: Set<string>;
  toggle: (path: string) => void;
  selected: string | null;
  onSelect: (file: SourceFile) => void;
  filter: string;
}) {
  const isOpen = expanded.has(node.path);
  const matchesFilter = filter.length > 1 && node.name.toLowerCase().includes(filter.toLowerCase());
  if (node.kind === 'file') {
    return (
      <button
        className={cx(
          'flex w-full items-center gap-1.5 rounded px-1.5 py-[3px] text-left text-2xs',
          selected === node.path ? 'bg-accent-500/15 text-accent-100' : matchesFilter ? 'bg-yellow-500/10 text-yellow-100' : 'text-ink-300 hover:bg-ink-800/60',
        )}
        style={{ paddingLeft: depth * 12 + 6 }}
        onClick={() => onSelect(node.file!)}
        title={node.path}
      >
        <span className="w-7 shrink-0 rounded bg-ink-800/80 px-0.5 text-center font-mono text-[0.55rem] text-ink-400">{fileIcon(node.name)}</span>
        <span className="truncate">{node.name}</span>
        {node.file?.isEntryPoint && <span className="ml-auto shrink-0 text-[0.55rem] font-semibold text-accent-400">entry</span>}
        {node.file?.isTest && !node.file?.isEntryPoint && <span className="ml-auto shrink-0 text-[0.55rem] text-ink-600">test</span>}
      </button>
    );
  }
  return (
    <div>
      <button
        className="flex w-full items-center gap-1 rounded px-1.5 py-[3px] text-left text-2xs font-medium text-ink-200 hover:bg-ink-800/50"
        style={{ paddingLeft: depth * 12 + 6 }}
        onClick={() => toggle(node.path)}
      >
        <span className={cx('text-ink-500 transition-transform', isOpen && 'rotate-90')}>
          <Icon name="chevron" size={10} />
        </span>
        <span className="truncate">{node.name || 'root'}</span>
        <span className="ml-auto shrink-0 font-mono text-[0.55rem] text-ink-600">{node.children?.length ?? 0}</span>
      </button>
      {isOpen && node.children?.map((child) => (
        <TreeRow key={child.path} node={child} depth={depth + 1} expanded={expanded} toggle={toggle} selected={selected} onSelect={onSelect} filter={filter} />
      ))}
    </div>
  );
}

export function Explorer() {
  const { project, report } = useProjectOutlet();
  const [searchParams, setSearchParams] = useSearchParams();
  // Expand the top-level folders by default so the tree is useful immediately.
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const roots = new Set<string>();
    for (const file of report.files) {
      const parts = file.path.split('/');
      if (parts.length > 1) roots.add(parts[0]);
    }
    return new Set([...roots, '']);
  });
  const [selectedPath, setSelectedPath] = useState<string | null>(searchParams.get('file'));
  const [content, setContent] = useState<{ path: string; content: string } | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ path: string; line: number; preview: string }> | null>(null);
  const [searching, setSearching] = useState(false);
  const [tab, setTab] = useState<'preview' | 'imports' | 'exports' | 'metadata'>('preview');
  const [sortBy, setSortBy] = useState<'path' | 'size' | 'lines' | 'complexity'>('path');
  const [kindFilter, setKindFilter] = useState<'all' | 'code' | 'test' | 'config' | 'docs'>('all');
  const [panelWidth, setPanelWidth] = useState(300);
  const debouncedSearch = useDebounced(searchQuery, 320);
  const containerRef = useRef<HTMLDivElement>(null);

  const tree = useMemo(() => buildTree(report.files), [report.files]);
  const analysisByPath = useMemo(() => new Map(report.fileAnalyses.map((a) => [a.path, a])), [report.fileAnalyses]);
  const selectedFile = selectedPath ? report.files.find((f) => f.path === selectedPath) ?? null : null;
  const selectedAnalysis = selectedPath ? analysisByPath.get(selectedPath) ?? null : null;

  // Auto-expand the path to the currently selected file.
  useEffect(() => {
    if (!selectedPath) return;
    const parts = selectedPath.split('/');
    setExpanded((current) => {
      const next = new Set(current);
      for (let i = 1; i < parts.length; i += 1) next.add(parts.slice(0, i).join('/'));
      return next;
    });
  }, [selectedPath]);

  useEffect(() => {
    const fromUrl = searchParams.get('file');
    if (fromUrl && fromUrl !== selectedPath) setSelectedPath(fromUrl);
  }, [searchParams, selectedPath]);

  const selectFile = useCallback(
    (file: SourceFile) => {
      setSelectedPath(file.path);
      setSearchParams({ file: file.path }, { replace: true });
      setTab('preview');
    },
    [setSearchParams],
  );

  useEffect(() => {
    if (!selectedPath) {
      setContent(null);
      return;
    }
    let cancelled = false;
    setLoadingFile(true);
    setFileError(null);
    api.projects
      .file(project.id, selectedPath)
      .then((result) => {
        if (!cancelled) setContent({ path: result.path, content: result.content });
      })
      .catch((err) => {
        if (!cancelled) {
          setFileError((err as Error).message);
          setContent(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingFile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, selectedPath]);

  useEffect(() => {
    if (debouncedSearch.trim().length < 2) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    setSearching(true);
    api.projects
      .search(project.id, debouncedSearch.trim(), 150)
      .then((result) => {
        if (!cancelled) setSearchResults(result.results);
      })
      .catch(() => {
        if (!cancelled) setSearchResults([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedSearch, project.id]);

  const flatFiles = useMemo(() => {
    const list = report.files.filter((f) => kindFilter === 'all' || f.kind === kindFilter);
    const withAnalysis = list.map((f) => ({ file: f, analysis: analysisByPath.get(f.path) }));
    withAnalysis.sort((a, b) => {
      switch (sortBy) {
        case 'size':
          return b.file.size - a.file.size;
        case 'lines':
          return b.file.lines - a.file.lines;
        case 'complexity':
          return (b.analysis?.complexity ?? 0) - (a.analysis?.complexity ?? 0);
        default:
          return a.file.path.localeCompare(b.file.path);
      }
    });
    return withAnalysis;
  }, [report.files, analysisByPath, kindFilter, sortBy]);

  const toggle = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  const inbound = useMemo(() => report.edges.filter((e) => e.to === selectedPath), [report.edges, selectedPath]);
  const outbound = useMemo(() => report.edges.filter((e) => e.from === selectedPath), [report.edges, selectedPath]);
  const findings = useMemo(() => report.findings.filter((f) => f.file === selectedPath && f.rule !== 'excluded-directory'), [report.findings, selectedPath]);

  const startResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const onMove = (e: MouseEvent) => setPanelWidth(Math.min(520, Math.max(200, startWidth + e.clientX - startX)));
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const lines = content?.content.split('\n') ?? [];
  const highlightQuery = searchQuery.trim().toLowerCase();

  return (
    <div ref={containerRef} className="flex min-h-[70vh] flex-col gap-3 lg:flex-row">
      {/* Left: tree + file list */}
      <div className="panel flex w-full shrink-0 flex-col overflow-hidden lg:w-auto" style={{ width: undefined }}>
        <div className="border-b border-ink-800/70 p-2">
          <div className="relative">
            <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-ink-500">
              <Icon name="search" size={12} />
            </span>
            <input className="input py-1 pl-7 text-2xs" placeholder="Find a file by name…" value={filter} onChange={(event) => setFilter(event.target.value)} />
          </div>
        </div>
        <div className="scroll-fade max-h-[38vh] overflow-y-auto p-1.5" style={{ width: panelWidth }}>
          <TreeRow node={tree} depth={0} expanded={expanded} toggle={toggle} selected={selectedPath} onSelect={selectFile} filter={filter} />
        </div>
        <div className="border-t border-ink-800/70 p-2">
          <div className="flex items-center gap-1">
            <input
              className="input py-1 text-2xs"
              placeholder="Search file contents (2+ chars)…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
            {searching && <Spinner size={12} />}
          </div>
          {searchResults && (
            <div className="mt-2 max-h-52 overflow-y-auto rounded border border-ink-800">
              <p className="border-b border-ink-800 px-2 py-1 text-[0.6rem] uppercase tracking-widest text-ink-500">{searchResults.length} matches</p>
              {searchResults.length === 0 && <p className="px-2 py-3 text-2xs text-ink-500">No matches found.</p>}
              {searchResults.map((result, i) => (
                <button
                  key={`${result.path}-${result.line}-${i}`}
                  className="block w-full px-2 py-1 text-left hover:bg-ink-800/60"
                  onClick={() => {
                    const file = report.files.find((f) => f.path === result.path);
                    if (file) selectFile(file);
                  }}
                >
                  <p className="truncate font-mono text-[0.6rem] text-ink-300">
                    {result.path}:{result.line}
                  </p>
                  <p className="truncate font-mono text-[0.6rem] text-ink-500">{result.preview.trim()}</p>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center justify-between border-t border-ink-800/70 px-2 py-1.5 text-[0.6rem] text-ink-500">
          <span>{report.files.length} files</span>
          <span>{formatBytes(report.project.totalBytes)}</span>
        </div>
      </div>

      <div className="hidden w-1 cursor-col-resize rounded bg-ink-800/50 hover:bg-accent-500/40 lg:block" onMouseDown={startResize} role="separator" aria-orientation="vertical" />

      {/* Right: preview */}
      <div className="panel flex min-w-0 flex-1 flex-col overflow-hidden">
        {!selectedPath ? (
          <div className="flex-1 p-6">
            <EmptyState
              icon={<Icon name="files" size={20} />}
              title="Select a file"
              description="Browse the tree to read source, inspect parsed imports and exports, or review per-file metrics. Files are shown as plain text and never executed."
            />
            <div className="mt-4 overflow-x-auto">
              <div className="mb-2 flex items-center gap-2">
                <span className="text-2xs uppercase tracking-widest text-ink-500">Largest files</span>
                <select className="input ml-auto w-auto py-0.5 text-2xs" value={kindFilter} onChange={(event) => setKindFilter(event.target.value as typeof kindFilter)}>
                  <option value="all">All kinds</option>
                  <option value="code">Code</option>
                  <option value="test">Tests</option>
                  <option value="config">Config</option>
                  <option value="docs">Docs</option>
                </select>
                <select className="input w-auto py-0.5 text-2xs" value={sortBy} onChange={(event) => setSortBy(event.target.value as typeof sortBy)}>
                  <option value="path">Path</option>
                  <option value="size">Size</option>
                  <option value="lines">Lines</option>
                  <option value="complexity">Complexity</option>
                </select>
              </div>
              <table className="table-base">
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Language</th>
                    <th className="text-right">Lines</th>
                    <th className="text-right">Size</th>
                    <th className="text-right">Complexity</th>
                  </tr>
                </thead>
                <tbody>
                  {flatFiles.slice(0, 25).map(({ file, analysis }) => (
                    <tr key={file.path} className="cursor-pointer" onClick={() => selectFile(file)}>
                      <td className="font-mono text-2xs text-ink-200">{file.path}</td>
                      <td>
                        <span className="flex items-center gap-1.5 text-2xs text-ink-400">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: languageColor(file.language) }} />
                          {file.language}
                        </span>
                      </td>
                      <td className="text-right font-mono text-2xs">{formatNumber(file.lines)}</td>
                      <td className="text-right font-mono text-2xs">{formatBytes(file.size)}</td>
                      <td className="text-right font-mono text-2xs">{analysis?.complexity ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 border-b border-ink-800/70 px-3 py-2">
              <span className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-2xs text-ink-300">{fileIcon(selectedPath)}</span>
              <div className="min-w-0">
                <p className="truncate font-mono text-xs text-ink-100">{selectedPath}</p>
                <p className="text-2xs text-ink-500">
                  {selectedFile ? `${formatNumber(selectedFile.lines)} lines · ${formatBytes(selectedFile.size)} · ${selectedFile.language} · ${selectedFile.kind}` : 'file metadata unavailable'}
                </p>
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                {selectedFile?.isEntryPoint && <Badge tone="accent">entry point</Badge>}
                {selectedFile?.isTest && <Badge tone="muted">test</Badge>}
                <Link to={`/projects/${project.id}/impact?file=${encodeURIComponent(selectedPath)}`} className="btn px-2 py-1 text-2xs">
                  Impact
                </Link>
              </div>
            </div>

            <div className="flex items-center gap-1 border-b border-ink-800/70 px-2">
              {(['preview', 'imports', 'exports', 'metadata'] as const).map((item) => (
                <button
                  key={item}
                  onClick={() => setTab(item)}
                  className={cx('relative px-3 py-1.5 text-2xs font-medium capitalize', tab === item ? 'text-ink-50' : 'text-ink-400 hover:text-ink-200')}
                >
                  {item}
                  {item === 'imports' && selectedAnalysis ? <span className="ml-1 font-mono text-ink-600">{selectedAnalysis.imports.length}</span> : null}
                  {item === 'exports' && selectedAnalysis ? <span className="ml-1 font-mono text-ink-600">{selectedAnalysis.exports.length}</span> : null}
                  {tab === item && <span className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-accent-400" />}
                </button>
              ))}
              <div className="ml-auto flex items-center gap-1 pr-1">
                {content && <CopyButton text={content.content} label="Copy source" />}
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto">
              {tab === 'preview' && (
                <div>
                  {loadingFile && (
                    <div className="flex items-center gap-2 p-4 text-xs text-ink-400">
                      <Spinner size={14} /> Loading file…
                    </div>
                  )}
                  {fileError && <p className="p-4 text-xs text-rose-300">{fileError}</p>}
                  {!loadingFile && !fileError && content && (
                    <div className="flex font-mono text-[0.7rem] leading-[1.55]">
                      <div className="select-none border-r border-ink-800/70 bg-ink-950/50 px-2 py-2 text-right text-ink-600" aria-hidden="true">
                        {lines.map((_, i) => (
                          <div key={i}>{i + 1}</div>
                        ))}
                      </div>
                      <pre className="min-w-0 flex-1 overflow-x-auto px-3 py-2">
                        {lines.map((line, i) => {
                          const match = highlightQuery && line.toLowerCase().includes(highlightQuery);
                          return (
                            <div key={i} className={cx('whitespace-pre', match && 'bg-yellow-500/10')}>
                              {line || ' '}
                            </div>
                          );
                        })}
                      </pre>
                    </div>
                  )}
                </div>
              )}

              {tab === 'imports' && selectedAnalysis && (
                <div className="p-3">
                  <p className="mb-2 text-2xs text-ink-500">
                    Parsed with {selectedAnalysis.parser === 'tree-sitter' ? 'tree-sitter' : 'regex fallback'} · {selectedAnalysis.parseErrors} parse errors
                  </p>
                  <table className="table-base">
                    <thead>
                      <tr>
                        <th>Line</th>
                        <th>Specifier</th>
                        <th>Kind</th>
                        <th>Resolved</th>
                        <th>Symbols</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedAnalysis.imports.map((imp, i) => (
                        <tr key={i}>
                          <td className="font-mono text-2xs text-ink-500">{imp.line}</td>
                          <td className="font-mono text-2xs text-ink-200">{imp.specifier}</td>
                          <td className="text-2xs text-ink-400">{imp.kind}</td>
                          <td className="font-mono text-2xs">
                            {imp.resolved ? (
                              <Link to={`/projects/${project.id}/explorer?file=${encodeURIComponent(imp.resolved)}`} className="text-accent-300 hover:text-accent-200">
                                {imp.resolved}
                              </Link>
                            ) : (
                              <span className="text-ink-500">{imp.isExternal ? 'external package' : 'unresolved'}</span>
                            )}
                          </td>
                          <td className="max-w-[16rem] truncate font-mono text-2xs text-ink-500">{imp.symbols.join(', ') || '—'}</td>
                        </tr>
                      ))}
                      {selectedAnalysis.imports.length === 0 && (
                        <tr>
                          <td colSpan={5} className="text-center text-xs text-ink-500">
                            No imports parsed for this file.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  <div className="mt-4 grid gap-2 sm:grid-cols-2">
                    <div className="panel-flat p-3">
                      <p className="stat-label">Imported by ({inbound.length})</p>
                      <ul className="mt-1.5 space-y-1">
                        {inbound.length === 0 && <li className="text-2xs text-ink-500">Nothing imports this file.</li>}
                        {inbound.map((edge) => (
                          <li key={edge.from}>
                            <Link className="font-mono text-2xs text-ink-300 hover:text-accent-300" to={`/projects/${project.id}/explorer?file=${encodeURIComponent(edge.from)}`}>
                              {edge.from}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="panel-flat p-3">
                      <p className="stat-label">Imports ({outbound.length})</p>
                      <ul className="mt-1.5 space-y-1">
                        {outbound.length === 0 && <li className="text-2xs text-ink-500">No resolved internal imports.</li>}
                        {outbound.map((edge) => (
                          <li key={edge.to}>
                            <Link className="font-mono text-2xs text-ink-300 hover:text-accent-300" to={`/projects/${project.id}/explorer?file=${encodeURIComponent(edge.to)}`}>
                              {edge.to}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'exports' && selectedAnalysis && (
                <div className="p-3">
                  {selectedAnalysis.exports.length === 0 ? (
                    <p className="text-xs text-ink-500">No exports detected in this file.</p>
                  ) : (
                    <table className="table-base">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>Kind</th>
                          <th>Line</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedAnalysis.exports.map((exp, i) => (
                          <tr key={`${exp.name}-${i}`}>
                            <td className="font-mono text-2xs text-ink-200">{exp.name}</td>
                            <td className="text-2xs text-ink-400">{exp.kind}</td>
                            <td className="font-mono text-2xs text-ink-500">{exp.line}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {tab === 'metadata' && selectedFile && selectedAnalysis && (
                <div className="grid gap-3 p-3 sm:grid-cols-2">
                  <div className="panel-flat p-3">
                    <p className="stat-label mb-2">File</p>
                    <dl className="space-y-1.5 text-2xs">
                      {[
                        ['Path', selectedFile.path],
                        ['Language', selectedFile.language],
                        ['Kind', selectedFile.kind],
                        ['Size', formatBytes(selectedFile.size)],
                        ['Lines', formatNumber(selectedFile.lines)],
                        ['Content hash', selectedFile.hash],
                      ].map(([label, value]) => (
                        <div key={label} className="flex justify-between gap-2">
                          <dt className="text-ink-500">{label}</dt>
                          <dd className="truncate font-mono text-ink-200">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div className="panel-flat p-3">
                    <p className="stat-label mb-2">Metrics</p>
                    <dl className="space-y-1.5 text-2xs">
                      {[
                        ['Significant lines', String(selectedAnalysis.sloc)],
                        ['Complexity', String(selectedAnalysis.complexity)],
                        ['Max nesting', String(selectedAnalysis.maxNesting)],
                        ['Functions', String(selectedAnalysis.functionCount)],
                        ['Comment lines', String(selectedAnalysis.commentLines)],
                        ['Documented', selectedAnalysis.hasDocComment ? 'yes' : 'no'],
                        ['Parser', selectedAnalysis.parser],
                      ].map(([label, value]) => (
                        <div key={label} className="flex justify-between gap-2">
                          <dt className="text-ink-500">{label}</dt>
                          <dd className="font-mono text-ink-200">{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  {findings.length > 0 && (
                    <div className="panel-flat p-3 sm:col-span-2">
                      <p className="stat-label mb-2">Findings for this file ({findings.length})</p>
                      <ul className="space-y-1">
                        {findings.map((finding) => (
                          <li key={finding.id} className="text-2xs text-ink-300">
                            <span className="font-mono text-ink-500">{finding.severity}</span> · {finding.title}
                            {finding.line ? <span className="font-mono text-ink-600"> (line {finding.line})</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
