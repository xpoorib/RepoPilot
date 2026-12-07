import type { Parser } from 'web-tree-sitter';
import type { ExportRecord, ImportRecord } from '../types.js';

export interface GoParseResult {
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

const unquote = (text: string) => text.replace(/^[`"]|[`"]$/g, '');

export function parseGo(parser: Parser, content: string): GoParseResult {
  const tree = parser.parse(content);
  const imports: ImportRecord[] = [];
  const exports: ExportRecord[] = [];
  let complexity = 0;
  let maxNesting = 0;
  let functionCount = 0;
  let commentLines = 0;
  let parseErrors = 0;

  if (!tree) return { imports, exports, complexity, maxNesting, functionCount, commentLines, parseErrors: 1 };
  const root = tree.rootNode;

  const walk = (node: Node, depth: number) => {
    if (node.type === 'ERROR' || node.isMissing) parseErrors += 1;
    if (node.type === 'comment') commentLines += node.text.split('\n').length;
    if (node.type === 'if_statement' || node.type === 'for_statement' || node.type === 'expression_case' || node.type === 'type_switch_statement' || node.type === 'select_statement') {
      complexity += 1;
    }
    if (node.type === 'function_declaration' || node.type === 'method_declaration') {
      functionCount += 1;
      maxNesting = Math.max(maxNesting, depth);
    }
    if (node.type === 'import_spec') {
      const pathNode = node.childForFieldName('path') ?? kids(node).find((c) => c.type === 'interpreted_string_literal' || c.type === 'raw_string_literal');
      if (pathNode) {
        const alias = node.childForFieldName('name');
        imports.push({
          specifier: unquote(pathNode.text),
          resolved: null,
          symbols: alias ? [alias.text] : [],
          kind: 'static',
          isExternal: false,
          line: node.startPosition.row + 1,
        });
      }
    }

    const isFn = node.type === 'function_declaration' || node.type === 'method_declaration';
    for (const child of allKids(node)) walk(child, isFn ? depth + 1 : depth);
  };
  walk(root, 0);

  for (const child of kids(root)) {
    if (child.type === 'function_declaration') {
      const name = child.childForFieldName('name');
      if (name && /^[A-Z]/.test(name.text)) exports.push({ name: name.text, kind: 'named', line: name.startPosition.row + 1 });
    } else if (child.type === 'type_declaration' || child.type === 'var_declaration' || child.type === 'const_declaration') {
      for (const spec of kids(child)) {
        const name = spec.childForFieldName?.('name');
        const id = name ?? kids(spec).find((c) => c.type === 'type_identifier' || c.type === 'identifier');
        if (id && /^[A-Z]/.test(id.text)) exports.push({ name: id.text, kind: 'named', line: id.startPosition.row + 1 });
      }
    }
  }

  tree.delete();
  return { imports, exports, complexity, maxNesting, functionCount, commentLines, parseErrors };
}
