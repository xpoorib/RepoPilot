import type { Parser } from 'web-tree-sitter';
import type { ExportRecord, ImportRecord } from '../types.js';

export interface JsParseResult {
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

const COMPLEXITY_NODES = new Set([
  'if_statement',
  'for_statement',
  'for_in_statement',
  'while_statement',
  'do_statement',
  'switch_case',
  'catch_clause',
  'ternary_expression',
  'binary_expression', // filtered by operator below
  'optional_chain',
]);

function line(node: Node): number {
  return node.startPosition.row + 1;
}

function collectString(node: Node): string {
  // string node -> string_fragment child, or template_string
  if (node.type === 'string') {
    const frag = kids(node).find((c) => c.type === 'string_fragment');
    return frag ? frag.text : node.text.replace(/^['"`]|['"`]$/g, '');
  }
  return node.text.replace(/^['"`]|['"`]$/g, '');
}

function importClauseSymbols(clause: Node | null): string[] {
  if (!clause) return [];
  const out: string[] = [];
  for (const child of kids(clause)) {
    switch (child.type) {
      case 'identifier':
        out.push('default');
        break;
      case 'namespace_import': {
        const id = kids(child).find((c) => c.type === 'identifier');
        out.push(id ? `* as ${id.text}` : '*');
        break;
      }
      case 'named_imports':
        for (const spec of kids(child)) {
          if (spec.type !== 'import_specifier') continue;
          const name = spec.childForFieldName('name');
          const alias = spec.childForFieldName('alias');
          out.push(alias ? `${name?.text ?? '?'} as ${alias.text}` : name?.text ?? '?');
        }
        break;
      default:
        break;
    }
  }
  return out;
}

/**
 * CommonJS destructuring: `const { a, b } = require('x')` reports a, b as used
 * symbols so unused-export heuristics stay accurate for CJS code.
 */
function requireSymbols(callNode: Node): string[] {
  const parent = callNode.parent;
  if (!parent || parent.type !== 'variable_declarator') return [];
  const name = parent.childForFieldName('name');
  if (!name) return [];
  if (name.type === 'identifier') return ['default'];
  if (name.type === 'object_pattern') {
    return kids(name)
      .map((prop) => {
        if (prop.type === 'shorthand_property_identifier_pattern' || prop.type === 'shorthand_property_identifier') return prop.text;
        if (prop.type === 'pair' || prop.type === 'pair_pattern' || prop.type === 'object_assignment_pattern') {
          return (prop.childForFieldName('key')?.text ?? '').replace(/^['"]|['"]$/g, '');
        }
        return '';
      })
      .filter(Boolean);
  }
  return [];
}

function matchFunctionLike(node: Node): boolean {
  return (
    node.type === 'function_declaration' ||
    node.type === 'function_expression' ||
    node.type === 'arrow_function' ||
    node.type === 'method_definition' ||
    node.type === 'generator_function_declaration'
  );
}

export function parseJsLike(parser: Parser, content: string): JsParseResult {
  const tree = parser.parse(content);
  const imports: ImportRecord[] = [];
  const exports: ExportRecord[] = [];
  let complexity = 0;
  let maxNesting = 0;
  let functionCount = 0;
  let commentLines = 0;
  let parseErrors = 0;

  if (!tree) {
    return { imports, exports, complexity, maxNesting, functionCount, commentLines, parseErrors: 1 };
  }

  const root = tree.rootNode;

  const walk = (node: Node, depth: number) => {
    if (node.type === 'ERROR' || node.isMissing) parseErrors += 1;
    if (node.type === 'comment') {
      const text = node.text;
      commentLines += text.split('\n').length;
    }
    if (matchFunctionLike(node)) {
      functionCount += 1;
      maxNesting = Math.max(maxNesting, depth);
    }
    if (COMPLEXITY_NODES.has(node.type)) {
      if (node.type === 'binary_expression') {
        const op = node.childForFieldName('operator')?.text ?? '';
        if (op === '&&' || op === '||' || op === '??') complexity += 1;
      } else if (node.type === 'optional_chain') {
        // Optional chaining is a mild complexity signal; weight it half via aggregate later.
        complexity += 0;
      } else {
        complexity += 1;
      }
    }

    if (node.type === 'import_statement') {
      const sourceNode = node.childForFieldName('source');
      if (sourceNode) {
        const clause = kids(node).find((c) => c.type === 'import_clause') ?? null;
        const isTypeOnly = node.text.trimStart().startsWith('import type');
        imports.push({
          specifier: collectString(sourceNode),
          resolved: null,
          symbols: importClauseSymbols(clause),
          kind: isTypeOnly ? 'type-only' : 'static',
          isExternal: false,
          line: line(node),
        });
      }
    } else if (node.type === 'export_statement') {
      const sourceNode = node.childForFieldName('source');
      if (sourceNode) {
        imports.push({
          specifier: collectString(sourceNode),
          resolved: null,
          symbols: [],
          kind: 're-export',
          isExternal: false,
          line: line(node),
        });
      }
      const declaration = node.childForFieldName('declaration');
      if (node.text.trimStart().startsWith('export default')) {
        exports.push({ name: 'default', kind: 'default', line: line(node) });
      } else if (declaration) {
        collectDeclarationExports(declaration, exports, line(node));
      }
      const clause = kids(node).find((c) => c.type === 'export_clause');
      if (clause) {
        for (const spec of kids(clause)) {
          if (spec.type !== 'export_specifier') continue;
          const name = spec.childForFieldName('name');
          const alias = spec.childForFieldName('alias');
          exports.push({
            name: alias?.text ?? name?.text ?? '?',
            kind: sourceNode ? 're-export' : 'named',
            line: line(spec),
          });
        }
      }
      const star = kids(node).find((c) => c.type === 'namespace_export');
      if (star) exports.push({ name: '*', kind: 're-export', line: line(node) });
    } else if (node.type === 'assignment_expression') {
      const left = node.childForFieldName('left');
      const right = node.childForFieldName('right');
      if (left && right) {
        const leftText = left.text;
        if (leftText === 'module.exports' || leftText === 'exports') {
          if (right.type === 'object') {
            for (const prop of kids(right)) {
              if (prop.type === 'shorthand_property_identifier' || prop.type === 'shorthand_property_identifier_pattern') {
                exports.push({ name: prop.text, kind: 'named', line: line(prop) });
              } else if (prop.type === 'pair') {
                const key = prop.childForFieldName('key');
                if (key) exports.push({ name: key.text.replace(/^['"]|['"]$/g, ''), kind: 'named', line: line(prop) });
              } else if (prop.type === 'spread_element') {
                const inner = kids(prop)[0];
                if (inner?.type === 'identifier' && inner.text === 'module') {
                  exports.push({ name: '*', kind: 're-export', line: line(prop) });
                }
              }
            }
          } else if (right.type === 'identifier') {
            exports.push({ name: right.text, kind: 'default', line: line(node) });
          } else if (right.type === 'function_expression' || right.type === 'arrow_function' || right.type === 'class') {
            exports.push({ name: 'default', kind: 'default', line: line(node) });
          }
        } else if (/^exports\.[A-Za-z_$][\w$]*$/.test(leftText)) {
          exports.push({ name: leftText.slice('exports.'.length), kind: 'named', line: line(node) });
        } else if (/^module\.exports\.[A-Za-z_$][\w$]*$/.test(leftText)) {
          exports.push({ name: leftText.slice('module.exports.'.length), kind: 'named', line: line(node) });
        }
      }
    } else if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      if (fn?.type === 'identifier' && fn.text === 'require') {
        const args = node.childForFieldName('arguments');
        const first = args?.namedChildren[0];
        if (first && (first.type === 'string' || first.type === 'template_string')) {
          imports.push({
            specifier: collectString(first),
            resolved: null,
            symbols: requireSymbols(node),
            kind: 'require',
            isExternal: false,
            line: line(node),
          });
        }
      }
    }

    // Dynamic imports: `import("./x")` parses as call_expression with `import` function.
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      if (fn && fn.type === 'import') {
        const args = node.childForFieldName('arguments');
        const first = args?.namedChildren[0];
        if (first && (first.type === 'string' || first.type === 'template_string')) {
          imports.push({
            specifier: collectString(first),
            resolved: null,
            symbols: [],
            kind: 'dynamic',
            isExternal: false,
            line: line(node),
          });
        }
      }
    }

    const childDepth = matchFunctionLike(node) ? depth + 1 : depth;
    for (const child of allKids(node)) walk(child, childDepth);
  };

  walk(root, 0);
  tree.delete();

  return {
    imports: dedupeImports(imports),
    exports: dedupeExports(exports),
    complexity,
    maxNesting,
    functionCount,
    commentLines,
    parseErrors,
  };
}

function collectDeclarationExports(decl: Node, out: ExportRecord[], lineNo: number) {
  switch (decl.type) {
    case 'function_declaration':
    case 'class_declaration':
    case 'interface_declaration':
    case 'enum_declaration':
    case 'type_alias_declaration': {
      const name = decl.childForFieldName('name');
      out.push({ name: name?.text ?? decl.text.slice(0, 24), kind: 'named', line: lineNo });
      break;
    }
    case 'lexical_declaration':
    case 'variable_declaration': {
      for (const d of kids(decl)) {
        if (d.type !== 'variable_declarator') continue;
        const name = d.childForFieldName('name');
        if (!name) continue;
        if (name.type === 'identifier') out.push({ name: name.text, kind: 'named', line: lineNo });
        else if (name.type === 'object_pattern' || name.type === 'array_pattern') {
          out.push({ name: name.text, kind: 'named', line: lineNo });
        }
      }
      break;
    }
    case 'abstract_class_declaration': {
      const name = decl.childForFieldName('name');
      if (name) out.push({ name: name.text, kind: 'named', line: lineNo });
      break;
    }
    default:
      break;
  }
}

function dedupeImports(imports: ImportRecord[]): ImportRecord[] {
  const seen = new Set<string>();
  return imports.filter((imp) => {
    const key = `${imp.specifier}|${imp.line}|${imp.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupeExports(exports: ExportRecord[]): ExportRecord[] {
  const seen = new Set<string>();
  return exports.filter((exp) => {
    const key = `${exp.name}|${exp.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
