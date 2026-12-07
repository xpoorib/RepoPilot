import { Parser, Language } from 'web-tree-sitter';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export type Grammar = 'typescript' | 'tsx' | 'python' | 'go';
type TsLanguage = Awaited<ReturnType<typeof Language.load>>;

const cache = new Map<Grammar, TsLanguage>();
let initPromise: Promise<void> | null = null;

function wasmPath(grammar: Grammar): string {
  const pkg = require.resolve('tree-sitter-wasms/package.json');
  return path.join(path.dirname(pkg), 'out', `tree-sitter-${grammar}.wasm`);
}

export async function initTreeSitter(): Promise<void> {
  if (!initPromise) initPromise = Parser.init();
  return initPromise;
}

export async function getLanguage(grammar: Grammar): Promise<TsLanguage> {
  const existing = cache.get(grammar);
  if (existing) return existing;
  await initTreeSitter();
  const lang = await Language.load(wasmPath(grammar));
  cache.set(grammar, lang);
  return lang;
}

export async function createParser(grammar: Grammar): Promise<Parser> {
  const lang = await getLanguage(grammar);
  const parser = new Parser();
  parser.setLanguage(lang);
  return parser;
}

/** Whether the tree-sitter runtime and grammars are usable in this process. */
export async function treeSitterAvailable(grammars: Grammar[] = ['typescript', 'python', 'go']): Promise<boolean> {
  try {
    for (const g of grammars) await getLanguage(g);
    return true;
  } catch {
    return false;
  }
}

export type TsTree = Awaited<ReturnType<Parser['parse']>>;
