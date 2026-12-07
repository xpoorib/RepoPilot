/**
 * Language detection and classification.
 *
 * All detection here is static and based on file names, extensions and
 * well-known marker files. Nothing from an imported project is ever executed.
 */

export interface LanguageDefinition {
  id: string;
  label: string;
  extensions: string[];
  filenames?: string[];
  /** Tree-sitter grammar shipped with tree-sitter-wasms, if we parse it. */
  grammar?: 'typescript' | 'tsx' | 'python' | 'go';
  color: string;
}

export const LANGUAGES: LanguageDefinition[] = [
  { id: 'typescript', label: 'TypeScript', extensions: ['.ts', '.mts', '.cts'], grammar: 'typescript', color: '#3178c6' },
  { id: 'tsx', label: 'TypeScript React', extensions: ['.tsx'], grammar: 'tsx', color: '#61dafb' },
  { id: 'javascript', label: 'JavaScript', extensions: ['.js', '.mjs', '.cjs'], grammar: 'typescript', color: '#f1e05a' },
  { id: 'jsx', label: 'JavaScript React', extensions: ['.jsx'], grammar: 'tsx', color: '#f1e05a' },
  { id: 'python', label: 'Python', extensions: ['.py', '.pyi'], grammar: 'python', color: '#3572A5' },
  { id: 'go', label: 'Go', extensions: ['.go'], grammar: 'go', color: '#00ADD8' },
  { id: 'rust', label: 'Rust', extensions: ['.rs'], color: '#dea584' },
  { id: 'java', label: 'Java', extensions: ['.java'], color: '#b07219' },
  { id: 'c', label: 'C', extensions: ['.c', '.h'], color: '#555555' },
  { id: 'cpp', label: 'C++', extensions: ['.cpp', '.cc', '.cxx', '.hpp', '.hh'], color: '#f34b7d' },
  { id: 'csharp', label: 'C#', extensions: ['.cs'], color: '#178600' },
  { id: 'ruby', label: 'Ruby', extensions: ['.rb'], color: '#701516' },
  { id: 'php', label: 'PHP', extensions: ['.php'], color: '#4F5D95' },
  { id: 'swift', label: 'Swift', extensions: ['.swift'], color: '#F05138' },
  { id: 'kotlin', label: 'Kotlin', extensions: ['.kt', '.kts'], color: '#A97BFF' },
  { id: 'dart', label: 'Dart', extensions: ['.dart'], color: '#00B4AB' },
  { id: 'scala', label: 'Scala', extensions: ['.scala'], color: '#c22d40' },
  { id: 'elixir', label: 'Elixir', extensions: ['.ex', '.exs'], color: '#6e4a7e' },
  { id: 'lua', label: 'Lua', extensions: ['.lua'], color: '#000080' },
  { id: 'shell', label: 'Shell', extensions: ['.sh', '.bash', '.zsh'], filenames: ['.bashrc', '.zshrc'], color: '#89e051' },
  { id: 'css', label: 'CSS', extensions: ['.css', '.scss', '.sass', '.less'], color: '#563d7c' },
  { id: 'html', label: 'HTML', extensions: ['.html', '.htm'], color: '#e34c26' },
  { id: 'vue', label: 'Vue', extensions: ['.vue'], color: '#41b883' },
  { id: 'svelte', label: 'Svelte', extensions: ['.svelte'], color: '#ff3e00' },
  { id: 'sql', label: 'SQL', extensions: ['.sql'], color: '#e38c00' },
  { id: 'json', label: 'JSON', extensions: ['.json', '.jsonc'], color: '#cbcb41' },
  { id: 'yaml', label: 'YAML', extensions: ['.yml', '.yaml'], color: '#cb171e' },
  { id: 'toml', label: 'TOML', extensions: ['.toml'], color: '#9c4221' },
  { id: 'markdown', label: 'Markdown', extensions: ['.md', '.mdx', '.markdown'], color: '#083fa1' },
  { id: 'dockerfile', label: 'Dockerfile', extensions: ['.dockerfile'], filenames: ['Dockerfile', 'Containerfile'], color: '#384d54' },
  { id: 'graphql', label: 'GraphQL', extensions: ['.graphql', '.gql'], color: '#e10098' },
  { id: 'proto', label: 'Protocol Buffers', extensions: ['.proto'], color: '#4285F4' },
  { id: 'xml', label: 'XML', extensions: ['.xml', '.svg'], color: '#0060ac' },
  { id: 'terraform', label: 'Terraform', extensions: ['.tf', '.tfvars'], color: '#7b42bc' },
  { id: 'plaintext', label: 'Plain text', extensions: ['.txt', '.log'], color: '#8b949e' },
  { id: 'unknown', label: 'Other', extensions: [], color: '#6e7681' },
];

export const LANGUAGES_ONLY = LANGUAGES.filter((l) => l.id !== 'unknown');
export const LANGUAGE_BY_ID = new Map(LANGUAGES.map((l) => [l.id, l]));
export const EXT_TO_LANGUAGE = new Map<string, LanguageDefinition>();
export const FILENAME_TO_LANGUAGE = new Map<string, LanguageDefinition>();
for (const lang of LANGUAGES) {
  for (const ext of lang.extensions) {
    const cur = EXT_TO_LANGUAGE.get(ext);
    // Longer extensions win (e.g. `.d.ts` style multi-dot handled by callers).
    if (!cur || ext.length > (cur.extensions[0]?.length ?? 0)) EXT_TO_LANGUAGE.set(ext, lang);
  }
  for (const name of lang.filenames ?? []) FILENAME_TO_LANGUAGE.set(name, lang);
}

/** Languages whose imports we can resolve into a dependency graph. */
export const RESOLVABLE_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx', 'python', 'go']);
/** Languages with a tree-sitter grammar active in this build. */
export const PARSED_LANGUAGES = new Set(['typescript', 'tsx', 'javascript', 'jsx', 'python', 'go']);

export function detectLanguage(filePath: string): LanguageDefinition {
  const base = filePath.split('/').pop() ?? filePath;
  const fromName = FILENAME_TO_LANGUAGE.get(base);
  if (fromName) return fromName;
  const lower = base.toLowerCase();
  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return LANGUAGE_BY_ID.get('dockerfile')!;
  if (lower === 'makefile' || lower === 'cmakelists.txt') return LANGUAGE_BY_ID.get('shell')!;
  if (lower === 'gemfile' || lower === 'rakefile') return LANGUAGE_BY_ID.get('ruby')!;
  const dot = lower.lastIndexOf('.');
  if (dot > 0) {
    const ext = lower.slice(dot);
    const lang = EXT_TO_LANGUAGE.get(ext);
    if (lang) return lang;
  }
  return LANGUAGE_BY_ID.get('unknown')!;
}

export interface FrameworkDetection {
  id: string;
  label: string;
  confidence: 'confirmed' | 'likely';
  evidence: string[];
}

interface PackageJson {
  name?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  workspaces?: unknown;
}

const JS_FRAMEWORKS: Array<{ id: string; label: string; deps: string[]; evidence: string }> = [
  { id: 'next', label: 'Next.js', deps: ['next'], evidence: 'next dependency' },
  { id: 'react', label: 'React', deps: ['react'], evidence: 'react dependency' },
  { id: 'vue', label: 'Vue', deps: ['vue'], evidence: 'vue dependency' },
  { id: 'svelte', label: 'Svelte', deps: ['svelte'], evidence: 'svelte dependency' },
  { id: 'angular', label: 'Angular', deps: ['@angular/core'], evidence: '@angular/core dependency' },
  { id: 'solid', label: 'Solid', deps: ['solid-js'], evidence: 'solid-js dependency' },
  { id: 'astro', label: 'Astro', deps: ['astro'], evidence: 'astro dependency' },
  { id: 'nuxt', label: 'Nuxt', deps: ['nuxt'], evidence: 'nuxt dependency' },
  { id: 'remix', label: 'Remix', deps: ['@remix-run/react'], evidence: '@remix-run/react dependency' },
  { id: 'fastify', label: 'Fastify', deps: ['fastify'], evidence: 'fastify dependency' },
  { id: 'express', label: 'Express', deps: ['express'], evidence: 'express dependency' },
  { id: 'nestjs', label: 'NestJS', deps: ['@nestjs/core'], evidence: '@nestjs/core dependency' },
  { id: 'hono', label: 'Hono', deps: ['hono'], evidence: 'hono dependency' },
  { id: 'koa', label: 'Koa', deps: ['koa'], evidence: 'koa dependency' },
  { id: 'trpc', label: 'tRPC', deps: ['@trpc/server'], evidence: '@trpc/server dependency' },
  { id: 'prisma', label: 'Prisma', deps: ['prisma', '@prisma/client'], evidence: 'prisma dependency' },
  { id: 'drizzle', label: 'Drizzle ORM', deps: ['drizzle-orm'], evidence: 'drizzle-orm dependency' },
  { id: 'sequelize', label: 'Sequelize', deps: ['sequelize'], evidence: 'sequelize dependency' },
  { id: 'typeorm', label: 'TypeORM', deps: ['typeorm'], evidence: 'typeorm dependency' },
  { id: 'jest', label: 'Jest', deps: ['jest'], evidence: 'jest dependency' },
  { id: 'vitest', label: 'Vitest', deps: ['vitest'], evidence: 'vitest dependency' },
  { id: 'playwright', label: 'Playwright', deps: ['@playwright/test'], evidence: '@playwright/test dependency' },
  { id: 'cypress', label: 'Cypress', deps: ['cypress'], evidence: 'cypress dependency' },
  { id: 'tailwind', label: 'Tailwind CSS', deps: ['tailwindcss'], evidence: 'tailwindcss dependency' },
  { id: 'vite', label: 'Vite', deps: ['vite'], evidence: 'vite dependency' },
  { id: 'webpack', label: 'Webpack', deps: ['webpack'], evidence: 'webpack dependency' },
  { id: 'eslint', label: 'ESLint', deps: ['eslint'], evidence: 'eslint dependency' },
  { id: 'reactflow', label: 'React Flow', deps: ['@xyflow/react', 'reactflow'], evidence: 'React Flow dependency' },
  { id: 'mermaid', label: 'Mermaid', deps: ['mermaid'], evidence: 'mermaid dependency' },
];

export function detectFrameworks(filePaths: string[], packageJsons: Map<string, PackageJson>): FrameworkDetection[] {
  const found = new Map<string, FrameworkDetection>();
  const pathSet = new Set(filePaths);
  const allDeps = new Set<string>();
  for (const pkg of packageJsons.values()) {
    for (const source of [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies]) {
      for (const dep of Object.keys(source ?? {})) allDeps.add(dep);
    }
  }
  for (const fw of JS_FRAMEWORKS) {
    const hit = fw.deps.find((d) => allDeps.has(d));
    if (hit) {
      found.set(fw.id, { id: fw.id, label: fw.label, confidence: 'confirmed', evidence: [`${fw.evidence} (${hit})`] });
    }
  }
  // Confirmed-by-marker fallbacks.
  if (!found.has('react') && (pathSet.has('src/App.tsx') || pathSet.has('src/App.jsx'))) {
    found.set('react', { id: 'react', label: 'React', confidence: 'likely', evidence: ['src/App.tsx present'] });
  }

  const has = (suffix: string) => filePaths.some((p) => p === suffix || p.endsWith('/' + suffix));
  const add = (id: string, label: string, evidence: string, confidence: 'confirmed' | 'likely' = 'confirmed') => {
    if (!found.has(id)) found.set(id, { id, label, confidence, evidence: [evidence] });
  };

  if (filePaths.some((p) => p.endsWith('manage.py'))) add('django', 'Django', 'manage.py present');
  if (filePaths.some((p) => p.endsWith('requirements.txt') || p.endsWith('pyproject.toml'))) {
    if (found.has('django')) found.get('django')!.confidence = 'confirmed';
  }
  if (filePaths.some((p) => p.endsWith('pyproject.toml')) && !found.has('python-poetry')) add('python-poetry', 'Poetry', 'pyproject.toml present', 'likely');
  if (filePaths.some((p) => p.endsWith('go.mod'))) add('go-modules', 'Go Modules', 'go.mod present');
  if (filePaths.some((p) => p.endsWith('Cargo.toml'))) add('cargo', 'Cargo', 'Cargo.toml present');
  if (filePaths.some((p) => p.endsWith('pom.xml'))) add('maven', 'Maven', 'pom.xml present');
  if (filePaths.some((p) => p.endsWith('build.gradle') || p.endsWith('build.gradle.kts'))) add('gradle', 'Gradle', 'build.gradle present');
  if (filePaths.some((p) => p.endsWith('composer.json'))) add('composer', 'Composer', 'composer.json present');
  if (filePaths.some((p) => p === 'Gemfile' || p.endsWith('/Gemfile'))) add('bundler', 'Bundler', 'Gemfile present');
  if (filePaths.some((p) => p.endsWith('mix.exs'))) add('phoenix', 'Elixir / Mix', 'mix.exs present');
  if (has('Dockerfile') || filePaths.some((p) => p.endsWith('/Dockerfile'))) add('docker', 'Docker', 'Dockerfile present');
  if (filePaths.some((p) => p.endsWith('docker-compose.yml') || p.endsWith('docker-compose.yaml') || p.endsWith('compose.yml'))) add('docker-compose', 'Docker Compose', 'compose file present');
  if (filePaths.some((p) => p.includes('.github/workflows/'))) add('github-actions', 'GitHub Actions', '.github/workflows present');
  if (filePaths.some((p) => p.endsWith('tsconfig.json'))) add('typescript', 'TypeScript', 'tsconfig.json present');
  if (filePaths.some((p) => p.endsWith('tailwind.config.js') || p.endsWith('tailwind.config.ts') || p.endsWith('tailwind.config.cjs'))) {
    if (!found.has('tailwind')) add('tailwind', 'Tailwind CSS', 'tailwind config present');
  }
  if (filePaths.some((p) => p.endsWith('schema.prisma'))) add('prisma', 'Prisma', 'schema.prisma present');
  if (filePaths.some((p) => p.endsWith('alembic.ini'))) add('alembic', 'Alembic', 'alembic.ini present');
  if (filePaths.some((p) => p.endsWith('Pipfile'))) add('pipenv', 'Pipenv', 'Pipfile present');

  return [...found.values()].sort((a, b) => a.label.localeCompare(b.label));
}

export function primaryLanguage(languageCounts: Map<string, number>): string | null {
  let best: string | null = null;
  let bestCount = 0;
  for (const [lang, count] of languageCounts) {
    if (lang === 'json' || lang === 'markdown' || lang === 'yaml' || lang === 'unknown' || lang === 'plaintext') continue;
    if (count > bestCount) {
      best = lang;
      bestCount = count;
    }
  }
  return best ?? (languageCounts.size ? [...languageCounts.keys()][0] : null);
}
