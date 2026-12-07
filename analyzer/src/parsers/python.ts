import type { Parser } from 'web-tree-sitter';
import type { ExportRecord, ImportRecord } from '../types.js';

export interface PyParseResult {
  imports: ImportRecord[];
  exports: ExportRecord[];
  complexity: number;
  maxNesting: number;
  functionCount: number;
  commentLines: number;
  parseErrors: number;
}

type Node = import('web-tree-sitter').Node;

/** Typed convenience accessors: web-tree-sitter returns (Node | null)[]. */
const kids = (node: Node): Node[] => (node.namedChildren?.filter((c): c is Node => c !== null) ?? []);
const allKids = (node: Node): Node[] => (node.children?.filter((c): c is Node => c !== null) ?? []);

function line(node: Node): number {
  return node.startPosition.row + 1;
}

function moduleText(node: Node | null): string {
  if (!node) return '';
  if (node.type === 'relative_import') {
    const prefix = kids(node).find((c) => c.type === 'import_prefix')?.text ?? '';
    const dotted = kids(node).find((c) => c.type === 'dotted_name');
    return prefix + (dotted?.text ?? '');
  }
  return node.text;
}

export function parsePython(parser: Parser, content: string): PyParseResult {
  const tree = parser.parse(content);
  const imports: ImportRecord[] = [];
  const exports: ExportRecord[] = [];
  let complexity = 0;
  let maxNesting = 0;
  let functionCount = 0;
  let commentLines = 0;
  let parseErrors = 0;

  if (!tree) return { imports, exports, complexity, maxNesting, functionCount, commentLines, parseErrors: 1 };

  const collectComments = (node: Node) => {
    if (node.type === 'comment') commentLines += node.text.split('\n').length;
    for (const child of kids(node)) collectComments(child);
  };
  collectComments(tree.rootNode);

  const root = tree.rootNode;

  const walk = (node: Node, depth: number) => {
    if (node.type === 'ERROR' || node.isMissing) parseErrors += 1;
    if (node.type === 'function_definition' || node.type === 'lambda') {
      if (node.type === 'function_definition') {
        functionCount += 1;
        maxNesting = Math.max(maxNesting, depth);
      }
    }
    if (node.type === 'if_statement' || node.type === 'for_statement' || node.type === 'while_statement' || node.type === 'except_clause' || node.type === 'conditional_expression' || node.type === 'boolean_operator') {
      complexity += 1;
    }

    if (node.type === 'import_statement') {
      for (const child of kids(node)) {
        if (child.type === 'dotted_name' || child.type === 'aliased_import') {
          const target = child.type === 'aliased_import' ? kids(child)[0] : child;
          imports.push({
            specifier: target?.text ?? child.text,
            resolved: null,
            symbols: [],
            kind: 'static',
            isExternal: false,
            line: line(node),
          });
        }
      }
    } else if (node.type === 'import_from_statement') {
      const modNode = node.childForFieldName('module_name') ?? kids(node).find((c) => c.type === 'dotted_name' || c.type === 'relative_import') ?? null;
      const mod = moduleText(modNode);
      const names: string[] = [];
      for (const child of kids(node)) {
        if (child === modNode) continue;
        if (child.type === 'dotted_name' && child.startIndex === modNode?.startIndex) continue;
        if (child.type === 'dotted_name' || child.type === 'aliased_import' || child.type === 'identifier') {
          names.push(child.type === 'aliased_import' ? kids(child)[0]?.text ?? child.text : child.text);
        } else if (child.type === 'wildcard_import') {
          names.push('*');
        }
      }
      if (mod) {
        imports.push({
          specifier: mod,
          resolved: null,
          symbols: names,
          kind: 'static',
          isExternal: false,
          line: line(node),
        });
      }
    } else if (node.type === 'decorator') {
      // Decorators can reference modules, not treated as imports.
    }

    const isFn = node.type === 'function_definition' || node.type === 'class_definition';
    for (const child of allKids(node)) walk(child, isFn ? depth + 1 : depth);
  };

  walk(root, 0);

  for (const child of kids(root)) {
    if (child.type === 'function_definition' || child.type === 'class_definition') {
      const name = child.childForFieldName('name');
      if (name && !name.text.startsWith('_')) exports.push({ name: name.text, kind: 'named', line: line(child) });
    } else if (child.type === 'expression_statement') {
      const assign = kids(child)[0];
      if (assign?.type === 'assignment') {
        const left = assign.childForFieldName('left');
        if (left?.type === 'identifier' && !left.text.startsWith('_')) {
          exports.push({ name: left.text, kind: 'named', line: line(assign) });
        } else if (left?.type === 'identifier' || left?.type === 'pattern_list') {
          // __all__ handling
          if (left.text === '__all__') {
            const right = assign.childForFieldName('right');
            if (right?.type === 'list' || right?.type === 'tuple') {
              for (const item of kids(right)) {
                if (item.type === 'string') exports.push({ name: item.text.replace(/['"]/g, ''), kind: 'named', line: line(item) });
              }
            }
          }
        }
      }
    }
  }

  tree.delete();
  return { imports, exports, complexity, maxNesting, functionCount, commentLines, parseErrors };
}
