const assert = require('node:assert/strict');
const test = require('node:test');
const { SymbolKind } = require('vscode-languageserver/node');
const { TextDocument } = require('vscode-languageserver-textdocument');
const { buildDocumentSymbols } = require('../out/documentSymbols.js');
const { parseTypeDeclarations } = require('../out/typeParser.js');

test('builds ordered document symbols directly from parsed declarations', () => {
  const source = [
    'Un caractere es un byte.',
    'Uma pessoa es uma estrutura com un byte denominado idade.',
    'O usuário es uma pessoa.',
    'para conte usando un caractere denominado letra:',
    '  Salir.'
  ].join('\n');
  const uri = 'file:///project/Tipos.llano';
  const document = TextDocument.create(uri, 'llano', 1, source);
  const parsed = parseTypeDeclarations(source);
  const { symbols, metrics } = buildDocumentSymbols(
    parsed,
    document
  );

  assert.deepEqual(symbols.map(symbol => symbol.name), [
    'caractere',
    'pessoa',
    'usuário',
    'conte usando'
  ]);
  assert.equal(symbols[1].kind, SymbolKind.Struct);
  assert.equal(symbols[1].children[0].name, 'idade');
  assert.equal(symbols[3].kind, SymbolKind.Function);
  assert.equal(symbols[3].children[0].name, 'letra');
  assert.equal(metrics.declarations, 2);
  assert.equal(metrics.globalVariables, 1);
  assert.equal(metrics.routines, 1);
  assert.equal(metrics.fields, 1);
  assert.equal(metrics.routineParameters, 1);
  assert.equal(metrics.symbols, symbols.length);
  assert.equal(
    metrics.documentSymbolNodes,
    symbols.length + metrics.fields +
      metrics.routineParameters + metrics.routineLocals
  );
  for (const symbol of symbols) {
    assert.ok(symbol.range.start.line <= symbol.range.end.line);
  }
});
