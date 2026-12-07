import { Parser, Language } from 'web-tree-sitter';
import path from 'node:path';
await Parser.init();
const wasmDir = path.join(process.cwd(),'node_modules/tree-sitter-wasms/out');
for (const lang of ['typescript','tsx','python','go']) {
  const L = await Language.load(path.join(wasmDir, `tree-sitter-${lang}.wasm`));
  const p = new Parser(); p.setLanguage(L);
  const code = lang==='python' ? 'from app.models import User\nimport os, sys\nfrom .util import x\nclass A:\n  def f(self): pass\n' :
    lang==='go' ? 'package main\nimport (\n "fmt"\n "github.com/x/y"\n)\nfunc Add(a int) int { return a }\n' :
    'import React from "react";\nimport { b } from "./b";\nexport const x = 1;\nexport default function Foo(){ return a ? 1 : 2 }\nexport class Bar {}\n';
  const t = p.parse(code);
  console.log('===',lang, t.rootNode.toString().slice(0,900));
}
