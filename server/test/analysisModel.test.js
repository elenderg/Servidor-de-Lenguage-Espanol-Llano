const assert = require('node:assert/strict');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { TextDocument } = require('vscode-languageserver-textdocument');
const {
  DeclarationDependencyGraph,
  getDocumentAnalysis,
  getWorkspaceDuplicateDeclarations,
  WorkspaceAnalysisIndex
} = require('../out/analysisModel.js');
const {
  getRoutineStatementWorkItems,
  getParsedReferences,
  getParserRegionKey,
  findTypeDeclarationBaseAtOffset,
  parseTypeDeclarationRegion,
  parseTypeDeclarationSyntax,
  parseTypeDeclarations,
  resolveRoutineStatementWorkItem,
  resolveRoutineSyntaxRegions,
  resolveTypeDeclarationSyntax
} = require('../out/typeParser.js');

const directory = 'file:///project';

function createWorkspace(sources) {
  const base = sources.map(source => parseTypeDeclarations(source.text));
  const catalog = {
    declarations: base.flatMap(parsed => parsed.declarations),
    globalVariables: base.flatMap(parsed => parsed.globalVariables),
    routines: base.flatMap(parsed => parsed.routines)
  };
  const documents = sources.map(source => {
    const parsed = parseTypeDeclarations(source.text, catalog);
    const uri = `${directory}/${source.name}`;
    const document = TextDocument.create(
      uri,
      'llano',
      1,
      source.text
    );
    return {
      uri,
      directory,
      document,
      parsed,
      analysis: getDocumentAnalysis(parsed, source.text.length)
    };
  });
  return {
    documents,
    index: new WorkspaceAnalysisIndex(documents)
  };
}

test('builds la position-preserving syntax tree and shared symbol index', () => {
  const source = [
    'Um caractere es um byte.',
    'Uma pessoa es uma estrutura com um byte denominado idade.',
    'O usuário es uma pessoa.',
    'para conte usando um caractere denominado letra:',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);

  assert.equal(analysis.root.kind, 'document');
  assert.ok(analysis.nodes.size > parsed.declarations.length);
  assert.ok(analysis.scopes.has('document'));
  for (const node of analysis.nodes.values()) {
    assert.ok(node.range.start >= 0);
    assert.ok(node.range.end <= source.length);
    if (node.parentId !== undefined) {
      const parent = analysis.nodes.get(node.parentId);
      assert.ok(parent);
      assert.ok(parent.childIds.includes(node.id));
      assert.ok(parent.range.start <= node.range.start);
      assert.ok(parent.range.end >= node.range.end);
    }
  }
  assert.equal(getDocumentAnalysis(parsed, source.length), analysis);
});

test('resolves variant record field references and reports unknown targets', () => {
  const source = [
    'Um número es um byte.',
    'Uma fração es uma estrutura com',
    '  Um número denominado numerador e',
    '  Um número denominado denominador,',
    '  Um número denominado número de cima sob el numerador e',
    '  Um número denominado número de baixo sob el denominador.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const targetOffset = source.indexOf('numerador', source.indexOf('sob'));
  const reference = analysis.findReferenceAt(targetOffset, 'field');

  assert.equal(reference.name, 'numerador');
  assert.equal(reference.container, 'fração');
  assert.equal(
    analysis.getDeclaration(reference).range.start,
    source.indexOf('numerador')
  );
  assert.ok(analysis.getDeclarationNodes(reference).length > 0);
  assert.ok(analysis.getSymbol(reference));
  assert.deepEqual(parsed.diagnostics, []);

  const misspelledSource = source.replace(
    'sob el numerador',
    'sob el numerado'
  );
  const misspelled = parseTypeDeclarations(misspelledSource);
  const diagnostic = misspelled.diagnostics.find(entry =>
    entry.message.startsWith('Invalid variant record:')
  );
  assert.match(diagnostic.message, /field "numerado".*structure "fração".*Did you mean "numerador"/u);
  assert.equal(
    misspelledSource.slice(diagnostic.range.start, diagnostic.range.end),
    'numerado'
  );
});

test('resolves fields whose names begin with the content type operator', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Uma caixa es uma estrutura.',
    'Uma cor es uma estrutura.',
    'Uma fonte es uma estrutura.',
    'Uma área de mensagens es uma estrutura com',
    '  Uma string denominada conteúdo atual e',
    '  Uma caixa denominada caixa.',
    'As instruções são uma área de mensagens.',
    'O painel de informações es uma área de mensagens.',
    'La canetinha verde escuro es uma cor.',
    'La fonte es uma fonte.',
    'Rotina para pinte uma string no centro de uma caixa com uma cor e uma fonte:',
    '  Salir.',
    'Rotina para exiba as instruções:',
    '  Pinte el conteúdo atual destas instruções no centro dessa caixa destas instruções usando la canetinha verde escuro e la fonte.',
    'Rotina para exiba el painel de informações:',
    '  Pinte el conteúdo atual deste painel de informações no centro dessa caixa deste painel de informações com la canetinha verde escuro e la fonte.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const calls = parsed.routines
    .filter(routine => routine.name.normalizedName.startsWith('exiba'))
    .flatMap(routine => routine.calls);

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call => call.target?.name.normalizedName === 'pinte'));
  assert.ok(calls.every(call =>
    call.fieldAccesses?.some(access =>
      access.reference.name === 'conteúdo atual'
    ) &&
    call.fieldAccesses.some(access => access.reference.name === 'caixa')
  ));
});

test('does not count parentheses inside strings when finding routine headers', () => {
  const parsed = parseTypeDeclarations([
    'Rotina para inicie:',
    '  Escreva "(" para StdOut.',
    'Rotina para finalize:',
    '  Salir.'
  ].join('\n'));

  assert.deepEqual(
    parsed.routines.map(routine => routine.name.name),
    ['inicie', 'finalize']
  );
});

test('does not parse routine headers inside string literals', () => {
  const parsed = parseTypeDeclarations([
    'Rotina para emita mensagem:',
    '  Escreva "para determine se não: literal" para StdOut.',
    'Rotina para finalize:',
    '  Salir.'
  ].join('\n'));

  assert.deepEqual(
    parsed.routines.map(routine => routine.name.name),
    ['emita mensagem', 'finalize']
  );
  assert.equal(
    parsed.diagnostics.some(diagnostic =>
      diagnostic.message === '"não" cannot be part of la boolean function header.'
    ),
    false
  );
});

test('does not split conditional statements at semicolons inside strings', () => {
  const source = [
    'Rotina para execute:',
    '  Se la condição estiver ativa, foo "parte; restante".',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const diagnostic = parsed.diagnostics.find(item =>
    item.message.startsWith('No compatible routine found')
  );

  assert.ok(diagnostic);
  assert.equal(
    source.slice(diagnostic.range.start, diagnostic.range.end),
    'foo "parte; restante"'
  );
});

test('rejects la cross-file call with incompatible sibling scalar types', () => {
  const typeSource = [
    'Um puntero es uma estrutura com 4 bytes.',
    'Um caractere inicial es um puntero para um byte.',
    'Um caractere final es um puntero para um byte.',
    'Uma string es uma estrutura com',
    '  Um caractere inicial e',
    '  Um caractere final.',
    'Uma quantidade de bytes es uma contagem.',
    'Uma contagem es um número.',
    'Uma quantidade de caracteres es uns twips.',
    'Um twip es um número.',
    'Um número es uma estrutura.'
  ].join('\n');
  const routineSource = [
    'Función para atribua la quantidade de caracteres duma string para uma quantidade de caracteres:',
    '  Salir.',
    'para reaponte um puntero usando uma quantidade de bytes:',
    '  Salir.'
  ].join('\n');
  const callerSource = [
    'para acrescente um byte no final de uma string:',
    '  Reaponte el caractere inicial desta string usando la quantidade de caracteres desta string mais 1.'
  ].join('\n');
  const baseParseOptions = {
    resolveRoutineCalls: false,
    resolveRoutineParameterTypes: false
  };
  const base = [
    parseTypeDeclarations(typeSource, undefined, undefined, baseParseOptions),
    parseTypeDeclarations(routineSource, undefined, undefined, baseParseOptions)
  ];
  const catalog = {
    declarations: base.flatMap(parsed => parsed.declarations),
    globalVariables: base.flatMap(parsed => parsed.globalVariables),
    routines: base.flatMap(parsed => parsed.routines)
  };
  const parsed = parseTypeDeclarations(callerSource, catalog);
  const call = parsed.routines[0].calls[0];

  assert.equal(call.target, undefined);
  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('accepts la base-type number literal but rejects la numeric expression for la derived scalar', () => {
  const typeSource = [
    'Um número es uma estrutura.',
    'Uma contagem es um número.',
    'Uma quantidade de bytes es uma contagem.',
    'Um ABC es uma estrutura com um número.',
    'Um puntero es uma estrutura.',
    'Um endereço do ABC es um puntero para um ABC.'
  ].join('\n');
  const routineSource = [
    'Rotina para associe um puntero usando uma quantidade de bytes:',
    '  Salir.'
  ].join('\n');
  const callerSource = [
    'Rotina para faça algo:',
    '  Associe um endereço do ABC denominado original endereço do ABC usando 256.',
    '  Associe um endereço do ABC usando 256 vezes la magnitude dum ABC.'
  ].join('\n');
  const baseParseOptions = {
    resolveRoutineCalls: false,
    resolveRoutineParameterTypes: false
  };
  const base = [
    parseTypeDeclarations(typeSource, undefined, undefined, baseParseOptions),
    parseTypeDeclarations(routineSource, undefined, undefined, baseParseOptions)
  ];
  const catalog = {
    declarations: base.flatMap(parsed => parsed.declarations),
    globalVariables: base.flatMap(parsed => parsed.globalVariables),
    routines: base.flatMap(parsed => parsed.routines)
  };
  const parsed = parseTypeDeclarations(callerSource, catalog);
  const caller = parsed.routines[0];
  const [literalCall, expressionCall] = caller.calls;

  assert.equal(literalCall.target?.name.normalizedName, 'associe');
  assert.equal(expressionCall.target, undefined);
  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('resolves pointer fields through contracted local variable owners', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma contagem es um número.',
    'Uma quantidade de bytes es uma contagem.',
    'Um byte es uma estrutura.',
    'Um puntero es uma estrutura com 4 bytes.',
    'Um caractere inicial es um puntero para um byte.',
    'Um caractere final es um puntero para um byte.',
    'Uma string es uma estrutura com',
    '  Um caractere inicial e',
    '  Um caractere final.',
    'Um trecho es uma string.',
    'Rotina para reaponte um puntero usando uma quantidade de bytes:',
    '  Salir.',
    'Rotina para obtenha uma quantidade de bytes denominada quantidade de caracteres:',
    '  Reaponte el caractere inicial dum trecho usando la quantidade de caracteres.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'obtenha'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(caller.calls[0].target?.name.normalizedName, 'reaponte');
  assert.equal(caller.calls[0].arguments[0].name,
    'el caractere inicial dum trecho');
  assert.ok(caller.localVariables.some(variable =>
    variable.name.normalizedName === 'trecho' &&
    variable.type.normalizedName === 'trecho'
  ));
  assert.ok(caller.calls[0].fieldAccesses?.some(access =>
    access.reference.name === 'caractere inicial'
  ));
});

test('preserves the full symbol catalog for large comment-free documents', () => {
  const alphabeticName = index => {
    let name = '';
    do {
      name = String.fromCharCode(97 + index % 26) + name;
      index = Math.floor(index / 26) - 1;
    } while (index >= 0);
    return name;
  };
  const count = 1200;
  const source = Array.from(
    { length: count },
    (_, index) => `Uma pessoa tipo${alphabeticName(index)} es uma estrutura.`
  ).join('\n');
  const parsed = parseTypeDeclarations(source);

  assert.equal(parsed.declarations.length, count);
  assert.equal(parsed.symbols.entries.length, count + 2);
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(parsed.declarations[0].name.name, 'pessoa tipoa');
  assert.equal(
    parsed.declarations.at(-1).name.name,
    `pessoa tipo${alphabeticName(count - 1)}`
  );

  const withComment = parseTypeDeclarations(
    'Uma pessoa es uma estrutura. [ comentário ]\nO valor es uma pessoa.'
  );
  assert.equal(withComment.declarations.length, 1);
  assert.equal(withComment.globalVariables.length, 1);
  assert.deepEqual(withComment.diagnostics, []);
});

test('records region boundaries and reuses unchanged routine checkpoints', () => {
  const source = [
    'Uma pessoa es uma estrutura.',
    'La pessoa es uma pessoa.',
    'Rotina para primeira:',
    '  Segunda.',
    '  Salir.',
    'Rotina para segunda:',
    '  Salir.',
    'Rotina para terceira:',
    '  Salir.'
  ].join('\n');
  const previous = parseTypeDeclarations(source);
  assert.deepEqual(previous.diagnostics, []);
  assert.deepEqual(
    previous.regions.map(region => region.kind),
    ['type', 'global-variable', 'routine', 'routine', 'routine']
  );
  for (const region of previous.regions) {
    assert.ok(region.range.start <= region.range.end);
    assert.equal(
      source.slice(region.range.start, region.range.end).length,
      region.range.end - region.range.start
    );
    if (region.kind === 'routine') {
      assert.ok(region.headerRange);
      assert.ok(region.bodyRange);
      assert.equal(region.headerRange.end, region.bodyRange.start);
      assert.equal(region.range.end, region.bodyRange.end);
    }
  }

  const updatedSource = source.replace(
    'Rotina para segunda:\n  Salir.',
    'Rotina para segunda:\n  Interrumpir.'
  );
  const metrics = {};
  const incrementallyParsed = parseTypeDeclarations(
    updatedSource,
    undefined,
    value => Object.assign(metrics, value),
    {
      reusableRoutineRegions: {
        source,
        routines: previous.routines,
        allRoutines: previous.routines
      }
    }
  );
  const fullyParsed = parseTypeDeclarations(updatedSource);

  assert.equal(metrics.reusedRoutineCount, 2);
  assert.notEqual(incrementallyParsed.routines[0], previous.routines[0]);
  assert.notEqual(incrementallyParsed.routines[1], previous.routines[1]);
  assert.notEqual(incrementallyParsed.routines[2], previous.routines[2]);
  assert.deepEqual(
    incrementallyParsed.routines[0].range,
    fullyParsed.routines[0].range
  );
  assert.equal(
    incrementallyParsed.routines[0].calls[0].target,
    incrementallyParsed.routines[1]
  );
  assert.deepEqual(incrementallyParsed.diagnostics, fullyParsed.diagnostics);
  assert.deepEqual(incrementallyParsed.regions, fullyParsed.regions);
  assert.deepEqual(
    getParsedReferences(incrementallyParsed),
    getParsedReferences(fullyParsed)
  );
  const incrementalNodes = [
    ...getDocumentAnalysis(incrementallyParsed, updatedSource.length).nodes.values()
  ].map(node => [node.kind, node.range, node.symbolId]);
  const fullNodes = [
    ...getDocumentAnalysis(fullyParsed, updatedSource.length).nodes.values()
  ].map(node => [node.kind, node.range, node.symbolId]);
  assert.deepEqual(incrementalNodes, fullNodes);

  const shiftedSource = `\n${source}`;
  const shiftedMetrics = {};
  const shifted = parseTypeDeclarations(
    shiftedSource,
    undefined,
    value => Object.assign(shiftedMetrics, value),
    {
      reusableRoutineRegions: {
        source,
        routines: previous.routines,
        allRoutines: previous.routines
      }
    }
  );
  assert.equal(shiftedMetrics.reusedRoutineCount, previous.routines.length);
  assert.deepEqual(
    shifted.regions,
    parseTypeDeclarations(shiftedSource).regions
  );
  assert.deepEqual(
    getParsedReferences(shifted),
    getParsedReferences(parseTypeDeclarations(shiftedSource))
  );
  const shiftedNodes = [
    ...getDocumentAnalysis(shifted, shiftedSource.length).nodes.values()
  ].map(node => [node.kind, node.range, node.symbolId]);
  const fullShiftedNodes = [
    ...getDocumentAnalysis(
      parseTypeDeclarations(shiftedSource),
      shiftedSource.length
    ).nodes.values()
  ].map(node => [node.kind, node.range, node.symbolId]);
  assert.deepEqual(shiftedNodes, fullShiftedNodes);

  const separatorEdit = source.replace(
    '  Salir.\nRotina para segunda:',
    '  Salir.\n\nRotina para segunda:'
  );
  const separatorMetrics = {};
  const separatorParsed = parseTypeDeclarations(
    separatorEdit,
    undefined,
    value => Object.assign(separatorMetrics, value),
    {
      reusableRoutineRegions: {
        source,
        routines: previous.routines,
        allRoutines: previous.routines
      }
    }
  );
  const fullSeparatorParsed = parseTypeDeclarations(separatorEdit);
  assert.equal(separatorMetrics.reusedRoutineCount, previous.routines.length);
  assert.deepEqual(separatorParsed.regions, fullSeparatorParsed.regions);
  assert.deepEqual(
    [...getDocumentAnalysis(separatorParsed, separatorEdit.length).nodes.values()]
      .map(node => [node.kind, node.range, node.symbolId]),
    [...getDocumentAnalysis(fullSeparatorParsed, separatorEdit.length).nodes.values()]
      .map(node => [node.kind, node.range, node.symbolId])
  );
});

test('resolves only declaration regions outside the dependency closure', () => {
  const uri = `${directory}/types.llano`;
  const source = [
    'Uma pessoa es uma estrutura.',
    'Um cliente es uma pessoa.',
    'Uma palavra es um byte.'
  ].join('\n');
  const previous = parseTypeDeclarations(source);
  const graph = new DeclarationDependencyGraph([{
    uri,
    directory,
    parsed: previous,
    analysis: getDocumentAnalysis(previous, source.length)
  }]);
  const pessoaRegion = graph.getRegions(uri).find(region =>
    region.region.kind === 'type' && region.region.name === 'pessoa'
  );
  const clienteRegion = graph.getRegions(uri).find(region =>
    region.region.kind === 'type' && region.region.name === 'cliente'
  );
  const palavraRegion = graph.getRegions(uri).find(region =>
    region.region.kind === 'type' && region.region.name === 'palavra'
  );
  assert.ok(pessoaRegion);
  assert.ok(clienteRegion);
  assert.ok(palavraRegion);
  const affected = graph.getAffectedRegionsForDeclarationChanges(
    directory,
    [{ kind: 'type', normalizedName: 'pessoa' }],
    [pessoaRegion.id]
  );
  assert.ok(affected.has(pessoaRegion.id));
  assert.ok(affected.has(clienteRegion.id));
  assert.equal(affected.has(palavraRegion.id), false);

  const updatedSource = source.replace(
    'Uma pessoa es uma estrutura.',
    'Uma pessoa es um byte.'
  );
  const syntax = parseTypeDeclarationSyntax(updatedSource);
  const reusableRegionKeys = new Set(
    syntax.regions
      .filter(region => region.kind === 'type' && region.name === 'palavra')
      .map(region => getParserRegionKey(region))
  );
  const metrics = {};
  const incremental = parseTypeDeclarations(
    updatedSource,
    undefined,
    value => Object.assign(metrics, value),
    {
      reusableSemanticRegions: {
        source,
        parsed: previous,
        regionKeys: reusableRegionKeys
      }
    }
  );
  const complete = parseTypeDeclarations(updatedSource);
  assert.equal(metrics.reusedSemanticRegionCount, 1);
  assert.equal(metrics.declarationResolutionStrategy, 'worklist');
  assert.deepEqual(incremental.declarations, complete.declarations);
  assert.deepEqual(incremental.diagnostics, complete.diagnostics);
  assert.deepEqual(getParsedReferences(incremental), getParsedReferences(complete));
  assert.deepEqual(
    incremental.symbols.entries.map(symbol => [
      symbol.normalizedName,
      symbol.kind,
      symbol.scale,
      symbol.isScalar
    ]),
    complete.symbols.entries.map(symbol => [
      symbol.normalizedName,
      symbol.kind,
      symbol.scale,
      symbol.isScalar
    ])
  );
});

test('verifies routine worklists and falls back when la reused snapshot differs', () => {
  const source = [
    'Rotina para primeira:',
    '  Salir.'
  ].join('\n');
  const previous = parseTypeDeclarations(source);
  const defaultMetrics = {};
  parseTypeDeclarations(
    source,
    undefined,
    value => Object.assign(defaultMetrics, value)
  );
  assert.equal(defaultMetrics.routineResolutionStrategy, 'complete');
  const noReuseMetrics = {};
  const noReuse = parseTypeDeclarations(
    source,
    undefined,
    value => Object.assign(noReuseMetrics, value),
    {
      incrementalRoutineResolution: true,
      verifyIncrementalRoutineResolution: true,
      onIncrementalVerification: () => {
        throw new Error('Verification should be skipped when nothing is reused.');
      }
    }
  );
  assert.equal(noReuseMetrics.routineResolutionStrategy, 'complete');
  assert.equal(noReuseMetrics.routineVerificationStatus, 'not-requested');
  assert.deepEqual(noReuse.diagnostics, previous.diagnostics);
  const metrics = {};
  const verificationResults = [];
  const incrementalOptions = {
    incrementalRoutineResolution: true,
    verifyIncrementalRoutineResolution: true,
    onIncrementalVerification: matched => verificationResults.push(matched),
    reusableRoutineRegions: {
      source,
      routines: previous.routines,
      allRoutines: previous.routines
    }
  };
  const verified = parseTypeDeclarations(
    source,
    undefined,
    value => Object.assign(metrics, value),
    incrementalOptions
  );
  const complete = parseTypeDeclarations(source);

  assert.equal(metrics.routineResolutionStrategy, 'worklist');
  assert.equal(metrics.declarationResolutionStrategy, 'complete');
  assert.equal(metrics.routineVerificationStatus, 'matched');
  assert.equal(metrics.reusedRoutineCount, 1);
  assert.deepEqual(verificationResults, [true]);
  assert.deepEqual(verified.routines, complete.routines);
  assert.deepEqual(verified.diagnostics, complete.diagnostics);
  assert.deepEqual(getParsedReferences(verified), getParsedReferences(complete));

  previous.routines[0].isCompatible = !previous.routines[0].isCompatible;
  const fallbackMetrics = {};
  const fallback = parseTypeDeclarations(
    source,
    undefined,
    value => Object.assign(fallbackMetrics, value),
    incrementalOptions
  );
  assert.equal(fallbackMetrics.routineVerificationStatus, 'fallback');
  assert.deepEqual(verificationResults, [true, false]);
  assert.deepEqual(fallback.routines, complete.routines);
  assert.deepEqual(fallback.diagnostics, complete.diagnostics);
  assert.deepEqual(getParsedReferences(fallback), getParsedReferences(complete));
});

test('preserves external routine target ranges when rebasing reused routines', () => {
  const librarySource = [
    ' '.repeat(60),
    'Rotina para alvo:',
    '  Salir.'
  ].join('\n');
  const library = parseTypeDeclarations(librarySource);
  const workspaceSymbols = {
    declarations: [],
    globalVariables: [],
    routines: library.routines
  };
  const source = [
    'Rotina para edite:',
    '  Salir.',
    'Rotina para chamadora:',
    '  Alvo.',
    '  Salir.'
  ].join('\n');
  const previous = parseTypeDeclarations(source, workspaceSymbols);
  const previousTargetRange = previous.routines[1].calls[0].target.range;
  assert.ok(
    previousTargetRange.start >= previous.routines[1].range.start &&
    previousTargetRange.end <= previous.routines[1].bodyRange.end
  );
  const shiftedSource = `\n${source}`;
  const metrics = {};
  const incremental = parseTypeDeclarations(
    shiftedSource,
    workspaceSymbols,
    value => Object.assign(metrics, value),
    {
      incrementalRoutineResolution: true,
      verifyIncrementalRoutineResolution: true,
      reusableRoutineRegions: {
        source,
        routines: previous.routines,
        allRoutines: previous.routines
      }
    }
  );
  const complete = parseTypeDeclarations(shiftedSource, workspaceSymbols);

  assert.equal(metrics.routineVerificationStatus, 'matched');
  assert.equal(metrics.reusedRoutineCount, 2);
  assert.deepEqual(incremental.routines, complete.routines);
  assert.deepEqual(incremental.diagnostics, complete.diagnostics);
  assert.deepEqual(getParsedReferences(incremental), getParsedReferences(complete));
  assert.deepEqual(
    incremental.routines[1].calls[0].target.range,
    previousTargetRange
  );
});

test('rebinds cached calls to routines that are not eligible for reuse', () => {
  const source = [
    'Rotina para edite:',
    '  Salir.',
    'Rotina para alvo:',
    '  Inexistente.',
    'Rotina para chamadora:',
    '  Alvo.',
    '  Salir.'
  ].join('\n');
  const previous = parseTypeDeclarations(source);
  const reusableRoutines = previous.routines.filter(routine => {
    const region = previous.regions.find(candidate =>
      candidate.kind === 'routine' &&
      candidate.range.start === routine.range.start &&
      candidate.range.end === routine.bodyRange.end
    );
    return region?.complete;
  });
  assert.equal(reusableRoutines.length, 2);
  const shiftedSource = `\n${source}`;
  const metrics = {};
  const incremental = parseTypeDeclarations(
    shiftedSource,
    undefined,
    value => Object.assign(metrics, value),
    {
      incrementalRoutineResolution: true,
      verifyIncrementalRoutineResolution: true,
      reusableRoutineRegions: {
        source,
        routines: reusableRoutines,
        allRoutines: previous.routines
      }
    }
  );
  const complete = parseTypeDeclarations(shiftedSource);

  assert.equal(metrics.routineVerificationStatus, 'matched');
  assert.equal(metrics.reusedRoutineCount, 2);
  assert.deepEqual(incremental.routines, complete.routines);
  assert.deepEqual(incremental.diagnostics, complete.diagnostics);
  assert.deepEqual(getParsedReferences(incremental), getParsedReferences(complete));
  assert.equal(
    incremental.routines[2].calls[0].target,
    incremental.routines[1]
  );
});

test('marks only lexically and syntactically complete regions as reusable', () => {
  const source = [
    'Uma pessoa es uma estrutura.',
    'O valor es uma pessoa.',
    'Rotina para consulte:',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  assert.equal(parsed.regions.length, 3);
  for (const region of parsed.regions) {
    assert.equal(region.complete, true);
    assert.match(region.fingerprint, new RegExp(`^${region.kind}:`));
  }

  const changedSource = source.replace(
    'Uma pessoa es uma estrutura.',
    'Uma pessoa es um byte.'
  );
  const changed = parseTypeDeclarations(changedSource);
  assert.notEqual(
    parsed.regions[0].fingerprint,
    changed.regions[0].fingerprint
  );
  assert.deepEqual(
    parsed.regions.map(region => region.fingerprint),
    parseTypeDeclarations(source).regions.map(region => region.fingerprint)
  );

  const unclosedComment = parseTypeDeclarations(
    `${source}\n[ comentário aberto`
  );
  assert.ok(unclosedComment.regions.every(region => !region.complete));

  const incompleteRoutine = parseTypeDeclarations([
    'Rotina para consulte:',
    '  Salir'
  ].join('\n'));
  assert.equal(incompleteRoutine.regions[0].complete, false);
});

test('keeps trailing predicate phrases significant in alternate routine headers', () => {
  const parsed = parseTypeDeclarations([
    'Um número es uma estrutura.',
    'Rotina para arredonde um número para cima usando la potência imediata de dois;',
    'Rotina para arredonde um número para cima usando la próxima potência de dois;',
    'Rotina para arredonde um número para cima usando la potência de dois:',
    '  Salir.'
  ].join('\n'));

  assert.equal(parsed.diagnostics.filter(diagnostic =>
    diagnostic.message.includes('semantically equivalent')
  ).length, 0);
});

test('navigates derived type names to their base type declaration', () => {
  const { documents, index } = createWorkspace([
    {
      name: 'Tipos.llano',
      text: [
        'Uma cor es uma estrutura.',
        'Uma cor bem clara es uma cor.'
      ].join('\n')
    },
    {
      name: 'Rotinas.llano',
      text: [
        'Rotina para escolha aleatoriamente uma cor bem clara:',
        '  Salir.'
      ].join('\n')
    }
  ]);
  const typeDocument = documents.find(document =>
    document.uri.endsWith('/Tipos.llano')
  );
  const derivedType = typeDocument.parsed.declarations.find(declaration =>
    declaration.name.normalizedName === 'cor bem clara'
  );
  const offset = derivedType.name.range.start + 2;
  const baseType = findTypeDeclarationBaseAtOffset(typeDocument.parsed, offset);
  const definition = index.getTypeDeclaration(
    directory,
    baseType.normalizedName
  );

  assert.equal(baseType.name, 'cor');
  assert.equal(definition?.uri, typeDocument.uri);
  assert.equal(definition?.reference.name, 'cor');
});

test('exposes declaration syntax before semantic resolution', () => {
  const source = [
    'Uma pessoa es um tipo ausente.',
    'Rotina para consulte:',
    '  Salir.'
  ].join('\n');
  const syntax = parseTypeDeclarationSyntax(source, {}, true);
  const parsed = parseTypeDeclarations(source);
  const syntaxSnapshot = JSON.stringify({
    declarations: syntax.declarations,
    globalVariables: syntax.globalVariables,
    routines: syntax.routines,
    diagnostics: syntax.diagnostics
  });
  const unresolved = resolveTypeDeclarationSyntax(source, syntax);
  const externalType = parseTypeDeclarations(
    'Um tipo ausente es uma estrutura.'
  );
  const resolvedWithWorkspace = resolveTypeDeclarationSyntax(
    source,
    syntax,
    {
      declarations: externalType.declarations,
      globalVariables: [],
      routines: []
    }
  );

  assert.equal(syntax.source, source);
  assert.equal(syntax.parserSource.length, source.length);
  assert.deepEqual(syntax.diagnostics, []);
  assert.deepEqual(
    syntax.declarations.map(declaration => [
      declaration.name.normalizedName,
      declaration.range
    ]),
    parsed.declarations.map(declaration => [
      declaration.name.normalizedName,
      declaration.range
    ])
  );
  assert.deepEqual(
    syntax.routines.map(routine => [
      routine.name.normalizedName,
      routine.range,
      routine.bodyRange
    ]),
    parsed.routines.map(routine => [
      routine.name.normalizedName,
      routine.range,
      routine.bodyRange
    ])
  );
  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message === 'Unknown base type "tipo ausente".'
  ));
  assert.ok(unresolved.diagnostics.some(diagnostic =>
    diagnostic.message === 'Unknown base type "tipo ausente".'
  ));
  assert.equal(
    resolvedWithWorkspace.diagnostics.some(diagnostic =>
      diagnostic.message === 'Unknown base type "tipo ausente".'
    ),
    false
  );
  assert.equal(
    JSON.stringify({
      declarations: syntax.declarations,
      globalVariables: syntax.globalVariables,
      routines: syntax.routines,
      diagnostics: syntax.diagnostics
    }),
    syntaxSnapshot
  );
  assert.throws(
    () => resolveTypeDeclarationSyntax(`${source}\n`, syntax),
    /Syntax snapshot does not match the source document/u
  );
});

test('parses complete syntax regions from repository fixtures independently', () => {
  const fixtures = [
    path.join(__dirname, '../../client/testFixture/definition.llano'),
    path.join(__dirname, '../../client/testFixture/formatting.llano')
  ];
  let parsedRegionCount = 0;
  const profileSamples = [];

  for (const fixture of fixtures) {
    const source = readFileSync(fixture, 'utf8');
    const fullParse = parseTypeDeclarations(source);
    const syntaxSnapshot = parseTypeDeclarationSyntax(source);
    for (const region of fullParse.regions.filter(candidate =>
      candidate.syntacticallyComplete
    )) {
      const parsedRegion = parseTypeDeclarationRegion(
        source,
        region,
        metrics => profileSamples.push(metrics)
      );
      const expected = region.kind === 'type'
        ? syntaxSnapshot.declarations.find(declaration =>
          declaration.range.start === region.range.start &&
          declaration.range.end === region.range.end
        )
        : region.kind === 'global-variable'
          ? syntaxSnapshot.globalVariables.find(declaration =>
            declaration.range.start === region.range.start &&
            declaration.range.end === region.range.end
          )
          : syntaxSnapshot.routines.find(routine =>
            routine.range.start === region.range.start &&
            routine.bodyRange.end === region.range.end
          );
      assert.ok(expected, `${fixture}: region should match full parse`);
      assert.deepEqual(parsedRegion.declaration, expected);
      parsedRegionCount++;
    }

    const syntax = parseTypeDeclarationSyntax(source);
    const resolutionMetrics = {};
    const resolved = resolveTypeDeclarationSyntax(
      source,
      syntax,
      undefined,
      metrics => Object.assign(resolutionMetrics, metrics)
    );
    const semanticSnapshot = parsed => ({
      declarations: parsed.declarations,
      globalVariables: parsed.globalVariables,
      routines: parsed.routines,
      references: getParsedReferences(parsed),
      diagnostics: parsed.diagnostics
    });
    assert.deepEqual(
      semanticSnapshot(resolved),
      semanticSnapshot(fullParse),
      fixture.name
    );
    assert.ok(resolutionMetrics.totalMs >= resolutionMetrics.syntaxMs);
    assert.equal(
      resolutionMetrics.heapUsedBeforeBytes > 0,
      true
    );
    assert.equal(
      resolutionMetrics.sourceCodeUnits,
      source.length
    );
  }

  assert.ok(parsedRegionCount > 0);
  assert.equal(profileSamples.length, parsedRegionCount);
  assert.ok(profileSamples.every(sample =>
    sample.sourceCodeUnits > 0 &&
    sample.lexicalMs >= 0 &&
    sample.syntaxMs >= 0 &&
    sample.totalMs >= sample.lexicalMs + sample.syntaxMs
  ));
  const incompleteSource = 'Uma pessoa es um tipo ausente.';
  const semanticallyInvalid = parseTypeDeclarations(incompleteSource);
  const syntacticallyCompleteRegion = semanticallyInvalid.regions[0];
  assert.equal(syntacticallyCompleteRegion.syntacticallyComplete, true);
  assert.equal(syntacticallyCompleteRegion.complete, false);
  const parsedSemanticError = parseTypeDeclarationRegion(
    incompleteSource,
    syntacticallyCompleteRegion
  );
  assert.equal(parsedSemanticError.declaration.name.normalizedName, 'pessoa');

  const lexicallyIncompleteSource = `${incompleteSource}\n[ comentário aberto`;
  const syntacticallyIncompleteRegion =
    parseTypeDeclarations(lexicallyIncompleteSource).regions[0];
  assert.throws(
    () => parseTypeDeclarationRegion(
      lexicallyIncompleteSource,
      syntacticallyIncompleteRegion
    ),
    /Cannot parse la syntactically incomplete declaration region/u
  );
});

test('resolves selected routine regions equivalently to the full routine pass', () => {
  const fixtures = [
    {
      name: 'routine-worklist.llano',
      source: [
        'Uma pessoa es uma estrutura.',
        'Rotina para primeira:',
        '  Salir.',
        'Rotina para segunda:',
        '  Salir.'
      ].join('\n')
    },
    ...[
      path.join(__dirname, '../../client/testFixture/definition.llano'),
      path.join(__dirname, '../../client/testFixture/formatting.llano')
    ].map(fixture => ({
      name: fixture,
      source: readFileSync(fixture, 'utf8')
    }))
  ];
  let resolvedRoutineCount = 0;
  const profileSamples = [];

  for (const fixture of fixtures) {
    const { source } = fixture;
    const fullParse = parseTypeDeclarations(source);
    const syntax = parseTypeDeclarationSyntax(source);
    const routineRegions = syntax.regions.filter(region =>
      region.kind === 'routine' && region.syntacticallyComplete
    );
    for (const region of routineRegions) {
      const result = resolveRoutineSyntaxRegions(
        source,
        syntax,
        [region],
        undefined,
        metrics => profileSamples.push(metrics)
      );
      const expected = fullParse.routines.find(routine =>
        routine.range.start === region.range.start &&
        routine.bodyRange.end === region.range.end
      );
      assert.ok(expected, `${fixture.name}: routine region should match full parse`);
      assert.deepEqual(result.routines, [expected]);
      const expectedDiagnostics = fullParse.diagnostics.filter(diagnostic =>
        diagnostic.range.start >= region.range.start &&
        diagnostic.range.end <= region.range.end
      );
      assert.deepEqual(result.diagnostics, expectedDiagnostics);
      resolvedRoutineCount++;
    }
  }

  const batchSource = fixtures[0].source;
  const batchSyntax = parseTypeDeclarationSyntax(batchSource);
  const batchRegions = batchSyntax.regions.filter(region =>
    region.kind === 'routine' && region.syntacticallyComplete
  );
  const batchMetrics = {};
  const batch = resolveRoutineSyntaxRegions(
    batchSource,
    batchSyntax,
    batchRegions,
    undefined,
    metrics => Object.assign(batchMetrics, metrics)
  );
  const batchFullParse = parseTypeDeclarations(batchSource);
  assert.deepEqual(batch.routines, batchFullParse.routines);
  assert.deepEqual(batch.diagnostics, batchFullParse.diagnostics);
  assert.equal(batchMetrics.routineCount, batchRegions.length);
  assert.ok(batchMetrics.totalMs >= batchMetrics.symbolSetupMs);

  const librarySource = [
    'Um byte es um byte.',
    'Rotina para bar:',
    '  Salir.'
  ].join('\n');
  const callerSource = [
    'Rotina para some um byte denominado valor:',
    '  Salir.',
    'Rotina para teste:',
    '  Some 1.',
    '  Bar.',
    '  Salir.'
  ].join('\n');
  const library = parseTypeDeclarations(librarySource);
  const workspaceSymbols = {
    declarations: library.declarations,
    globalVariables: library.globalVariables,
    routines: library.routines
  };
  const callerSyntax = parseTypeDeclarationSyntax(callerSource);
  const callerFullParse = parseTypeDeclarations(
    callerSource,
    workspaceSymbols
  );
  const callerRoutineRegions = callerSyntax.regions.filter(region =>
    region.kind === 'routine' && region.syntacticallyComplete
  );
  const callerWorklist = resolveRoutineSyntaxRegions(
    callerSource,
    callerSyntax,
    callerRoutineRegions,
    workspaceSymbols
  );
  assert.deepEqual(callerWorklist.routines, callerFullParse.routines);
  assert.deepEqual(
    callerWorklist.diagnostics,
    callerFullParse.diagnostics.filter(diagnostic =>
      callerRoutineRegions.some(region =>
        diagnostic.range.start >= region.range.start &&
        diagnostic.range.end <= region.range.end
      )
    )
  );

  assert.ok(resolvedRoutineCount > 0);
  assert.equal(profileSamples.length, resolvedRoutineCount);
  assert.ok(profileSamples.every(sample =>
    sample.routineCount === 1 &&
    sample.routineCandidates >= sample.routineCount &&
    sample.totalMs >= sample.symbolSetupMs
  ));
});

test('resolves routine statements incrementally with full-pass equivalence', () => {
  const source = [
    'Um byte es um byte.',
    'Rotina para some um byte denominado valor:',
    '  Salir.',
    'Rotina para bar:',
    '  Salir.',
    'Rotina para teste:',
    '  Some 1.',
    '  Bar.',
    '  Salir.'
  ].join('\n');
  const fullParse = parseTypeDeclarations(source);
  const lazyParse = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    { resolveRoutineCalls: false }
  );
  const candidates = lazyParse.routines;
  for (const routine of lazyParse.routines) {
    const workItems = getRoutineStatementWorkItems(
      lazyParse.parserSource,
      routine
    );
    let state = {
      hasValidBooleanReturn: false,
      hasDecodeInstruction: false
    };
    for (let index = 0; index < workItems.length; index++) {
      const result = resolveRoutineStatementWorkItem(
        lazyParse.parserSource,
        routine,
        workItems[index],
        candidates,
        lazyParse.globalVariables,
        lazyParse.symbols,
        state,
        index === workItems.length - 1
      );
      state = result.state;
      lazyParse.diagnostics.push(...result.diagnostics);
    }
  }

  assert.deepEqual(lazyParse.routines, fullParse.routines);
  assert.deepEqual(lazyParse.diagnostics, fullParse.diagnostics);
  assert.deepEqual(
    getParsedReferences(lazyParse),
    getParsedReferences(fullParse)
  );
});

test('resolves la type magnitude used as la routine argument', () => {
  const source = [
    'Um número es uma estrutura.',
    'Rotina para adicione um número denominado parcela para um número denominado total:',
    '  Salir.',
    'Rotina para faça algo com um número:',
    '  Adicione la magnitude dum byte para el número.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine => routine.calls.length > 0);
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call?.target?.name.name, 'adicione');
  assert.equal(call?.arguments[0].name, 'la magnitude dum byte');
  assert.deepEqual(
    call?.typeReferences?.map(reference => reference.name),
    ['byte']
  );
});

test('resolves contracted address and content operators in routine arguments', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um puntero es um puntero para um número.',
    'Um pbyte es um puntero para um byte.',
    'Rotina para adicione um pbyte denominado endereço para um número denominado total:',
    '  Salir.',
    'Rotina para adicione um número denominado valor para um número denominado total:',
    '  Salir.',
    'Rotina para use um pbyte:',
    '  Salir.',
    'Rotina para use um byte:',
    '  Salir.',
    'Rotina para use um número:',
    '  Salir.',
    'Rotina para faça algo com um número:',
    '  Adicione el endereçamento dum byte para el número.',
    '  Adicione el conteúdo dum puntero para el número.',
    '  Use el conteúdo dum pbyte.',
    '  Use la magnitude duma estrutura.',
    '  Use la magnitude duns bytes.',
    '  Use la magnitude dumas estruturas.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine => routine.calls.length === 6);

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    caller?.calls.map(call => call.target?.parameters[0].type.name),
    ['pbyte', 'número', 'byte', 'número', 'número', 'número']
  );
  assert.deepEqual(
    caller?.calls.map(call => call.typeReferences?.[0].name),
    ['byte', 'puntero', 'pbyte', 'estrutura', 'bytes', 'estruturas']
  );
});

test('resolves scalar arguments after alternate right-shift predicates', () => {
  const { documents } = createWorkspace([
    {
      name: 'Tipos.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma unidade es um número.',
        'Um bit es uma unidade.',
        'Um código da cor es um número.'
      ].join('\n')
    },
    {
      name: 'Rotinas.llano',
      text: [
        'Rotina para desloque um número  para la direita uns bits;',
        'Rotina para desloque um número uns bits para la direita:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'teste.llano',
      text: [
        'Rotina para converta um código da cor para um número:',
        '  Desloque el código da cor para la direita 0 bits.',
        '  Desloque el código da cor para la direita 8 bits.'
      ].join('\n')
    }
  ]);
  const parsed = documents.find(document =>
    document.uri.endsWith('/teste.llano')
  ).parsed;
  const caller = parsed.routines.find(routine =>
    routine.parameters.some(parameter =>
      parameter.type.normalizedName === 'código da cor'
    )
  );

  assert.deepEqual(documents.flatMap(document => document.parsed.diagnostics), []);
  assert.deepEqual(
    caller.calls.map(call =>
      call.arguments.map(argument => argument.name)
    ),
    [
      ['el código da cor', '0 bits'],
      ['el código da cor', '8 bits']
    ]
  );
  assert.ok(caller.calls.every(call => call.target?.name.normalizedName === 'desloque'));
});

test('splits cross-file calls using alternate routine parameter separators', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma unidade es um número.',
        'Um bit es uma unidade.'
      ].join('\n')
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para desloque um número uns bits para la esquerda;',
        'Rotina para desloque um número para la esquerda uns bits:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste um número denominado valor e uns bits denominados contagem de deslocamentos:',
        '  Desloque el valor para la esquerda [usando] la contagem de deslocamentos.'
      ].join('\n')
    }
  ]);
  const caller = documents[2].parsed.routines[0];

  assert.deepEqual(documents[2].parsed.diagnostics, []);
  assert.equal(caller.calls[0].target.name.normalizedName, 'desloque');
  assert.deepEqual(
    caller.calls[0].arguments.map(argument => argument.name),
    ['el valor', 'la contagem de deslocamentos']
  );
  assert.deepEqual(
    caller.calls[0].target.parameters.map(parameter => parameter.type.name),
    ['número', 'bits']
  );
});

test('filters routine candidates by argument types without changing separator fallback', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma localização es uma estrutura.',
    'Um par de números es uma estrutura.',
    'Uma imagem es uma estrutura.',
    'Uma caixa es uma estrutura.',
    'Um índice es um número.',
    'Um twip es um número.',
    'Rotina para mova um índice sobre um número: Salir.',
    'Rotina para mova uma imagem usando uns twips: Salir.',
    'Rotina para mova uma imagem usando um par de números: Salir.',
    'Rotina para mova uma localização para um par de números: Salir.',
    'Rotina para mova uma caixa usando um par de números: Salir.',
    'Rotina para mova uma localização usando uns números denominados x e uns números denominados y: Salir.',
    'Rotina para mova uma localização usando um par de números: Salir.',
    'Rotina para teste com uma localização denominada localização e um par de números denominado par de números:',
    '  Mova la localização usando el par de números.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    { preferMostSpecificRoutineCandidates: false }
  );
  const caller = optimized.routines.find(routine =>
    routine.name.normalizedName === 'teste com'
  );
  const call = caller?.calls[0];
  const callProfile = optimizedMetrics.routineResolutionProfile.slowestCalls.find(
    profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') === 'Mova la localização usando el par de números'
  );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(call?.target?.parameters[0].type.normalizedName, 'localização');
  assert.equal(call?.target?.parameters[1].type.normalizedName, 'par de números');
  assert.equal(callProfile?.candidatesExamined, 2);
  assert.ok(callProfile?.candidatesRejectedByTypeCompatibility);
});

test('filters routine candidates by the first argument when later arguments are expressions', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma string es uma estrutura.',
    'Uma figura es uma estrutura.',
    'Uma cor es uma estrutura.',
    'Rotina para pinte uma string usando um número e uma cor: Salir.',
    'Rotina para pinte uma figura usando um número e uma cor: Salir.',
    'Rotina para pinte uma figura: Salir.',
    'Rotina para teste com uma string denominada texto e um número denominado número e uma cor denominada cor:',
    '  Pinte el texto usando el número mais 1 e la cor.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const caller = optimized.routines.find(routine =>
    routine.name.normalizedName === 'teste com'
  );
  const profileFor = metrics =>
    metrics.routineResolutionProfile.slowestCalls.find(profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') ===
        'Pinte el texto usando el número mais 1 e la cor'
    );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(caller?.calls[0].target?.parameters[0].type.normalizedName, 'string');
  assert.equal(profileFor(optimizedMetrics)?.candidatesExamined, 1);
  assert.equal(profileFor(completeMetrics)?.candidatesExamined, 3);
});

test('does not report la resolved field as an unknown variable for another overload', () => {
  const declarations = [
    'Um número es um byte.',
    'Uma lista es uma estrutura.',
    'Uma string es uma estrutura.',
    'Uma caixa es uma estrutura.',
    'Um símbolo es uma string.',
    'Um local es uma string.',
    'Um número da linha es um número.',
    'Um número da coluna es um número.',
    'Uma ceslula es uma lista com um número da linha, um número da coluna, um local, uma caixa e um símbolo.',
    'Rotina para obtenha um local usando um número da linha e um número da coluna:',
    '  Salir.',
    'Rotina para obtenha uma ceslula usando um número da linha e um número da coluna:',
    '  Salir.'
  ];
  const typedCallSource = [
    ...declarations,
    'Rotina para teste uma ceslula usando um número da linha e um número da coluna:',
    '  Obtenha el local desta ceslula usando el número da linha e el número da coluna.'
  ].join('\n');
  const typedCall = parseTypeDeclarations(typedCallSource);
  const resolvedCall = typedCall.routines[typedCall.routines.length - 1].calls[0];

  assert.deepEqual(typedCall.diagnostics, []);
  assert.equal(resolvedCall.target.parameters[0].type.normalizedName, 'local');
  assert.ok(resolvedCall.fieldAccesses.some(access =>
    access.reference.name === 'local'
  ));

  const mismatchedCallSource = [
    ...declarations,
    'Rotina para teste:',
    '  Asignar memoria para uma ceslula.',
    '  Atribua 1 para um número denominado número da linha.',
    '  Atribua 1 para um número denominado número da coluna.',
    '  Obtenha el local desta ceslula usando el número da linha e el número da coluna.'
  ].join('\n');
  const mismatchedCall = parseTypeDeclarations(mismatchedCallSource);

  assert.ok(mismatchedCall.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found for "Obtenha')
  ));
  assert.equal(mismatchedCall.diagnostics.some(diagnostic =>
    diagnostic.message.includes('Unknown variable "local desta ceslula"')
  ), false);
});

test('filters routine candidates using types resolved from structure fields', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Um par de números es uma estrutura.',
    'Uma localização es um par de números.',
    'Uma origem es uma localização.',
    'Uma imagem es uma estrutura.',
    'Uma caixa de texto es uma estrutura com uma origem denominada origem.',
    'Um valor da diferença es um par de números.',
    'Rotina para mova uma localização usando um par de números: Salir.',
    'Rotina para mova uma imagem usando uns twips: Salir.',
    'Rotina para mova uma imagem usando um par de números: Salir.',
    'Rotina para mova uma imagem usando uns números denominados x e uns números denominados y: Salir.',
    'Rotina para teste uma caixa de texto e um valor da diferença:',
    '  Mova la origem desta caixa de texto usando el valor da diferença.',
    '  Salir.'
  ].join('\n');
  let metrics;
  const parsed = parseTypeDeclarations(
    source,
    undefined,
    result => { metrics = result; }
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller?.calls[0];
  const callProfile = metrics.routineResolutionProfile.slowestCalls.find(
    profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') ===
        'Mova la origem desta caixa de texto usando el valor da diferença'
  );

  assert.deepEqual(
    call?.arguments.map(argument => argument.name),
    ['la origem desta caixa de texto', 'el valor da diferença']
  );
  assert.deepEqual(
    call?.target?.parameters.map(parameter => parameter.type.normalizedName),
    ['localização', 'par de números']
  );
  assert.equal(callProfile?.candidatesExamined, 1);
  assert.ok(
    callProfile?.candidatesRejectedByArgumentCount ||
      callProfile?.candidatesRejectedBySeparatorMismatch
  );
});

test('resolves nested selection cursors as generic list elements', () => {
  const workspace = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Uma lista es uma estrutura.',
        'Um número es uma estrutura.',
        'Um byte es um número.',
        'Um posicionamento es uma estrutura.',
        'Uma página es uma lista com um posicionamento denominado cursor de texto.',
        'Uma caixa es uma estrutura com uma página denominada seleção.',
        'Uma seleção de elementos es uma estrutura com um elemento denominado elemento âncora e um elemento denominado cursor de texto.',
        'Um elemento es uma listagem.',
        'Uma listagem es uma lista com uma seleção de elementos denominada seleção e uma caixa.',
        'Uma localização es uma estrutura.'
      ].join('\n')
    },
    {
      name: 'library.llano',
      text: [
        'Rotina para encontre um elemento em uma listagem usando uma localização (delimitando):',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste com uma listagem denominada listagem e uma localização denominada localização:',
        '  Encontre el cursor de texto desta seleção desta listagem na listagem usando la localização (delimitando).',
        '  Salir.',
        'Rotina para falhe com um byte denominado valor, uma listagem denominada listagem e uma localização denominada localização:',
        '  Encontre el valor na listagem usando la localização (delimitando).',
        '  Salir.'
      ].join('\n')
    }
  ]);
  const callerDocument = workspace.documents.find(document =>
    document.uri.endsWith('/caller.llano')
  );
  const callerRoutines = callerDocument?.parsed.routines;
  const resolvedCallStatement = 'Encontre el cursor de texto desta seleção desta listagem na listagem usando la localização (delimitando)';
  const resolvedRoutine = callerRoutines?.find(routine =>
    routine.name.normalizedName === 'teste com'
  );
  const resolvedCall = resolvedRoutine?.calls[0];
  const incompatibleCall = callerRoutines?.find(routine =>
    routine.name.normalizedName === 'falhe com'
  )?.calls[0];

  assert.ok(resolvedCall);
  assert.equal(resolvedCall?.target?.name.normalizedName, 'encontre');
  assert.ok(resolvedCall?.fieldAccesses?.some(access =>
    access.reference.normalizedName === 'cursor de texto' &&
    access.target.type.normalizedName === 'elemento'
  ));
  assert.ok(!callerDocument?.parsed.diagnostics.some(diagnostic =>
    diagnostic.range.start >= resolvedCall.name.range.start &&
    diagnostic.range.start <
      resolvedCall.name.range.start + resolvedCallStatement.length &&
    (
      diagnostic.message.startsWith('Unknown variable') ||
      diagnostic.message.startsWith('No compatible routine found')
    )
  ));
  assert.equal(incompatibleCall?.target, undefined);
  assert.ok(callerDocument?.parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('filters routine candidates using computed and declared field types', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma string es uma estrutura.',
    'Uma imagem es uma estrutura.',
    'Um pixel es um número.',
    'Uma largura es um número.',
    'Uma caixa es uma estrutura.',
    'Uma caixa real es uma estrutura com um número denominado largura.',
    'Rotina para atribua um número para uma largura: Salir.',
    'Rotina para atribua uma string para uma largura: Salir.',
    'Rotina para atribua uma imagem para uma largura: Salir.',
    'Función para atribua la largura duma caixa para um número: Salir.',
    'Rotina para teste uma caixa e uma caixa real:',
    '  Atribua la largura desta caixa para uma largura.',
    '  Atribua la largura desta caixa real para uma largura.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const caller = optimized.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const profileFor = (metrics, statement) =>
    metrics.routineResolutionProfile.slowestCalls.find(profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') ===
        statement
    );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.ok(caller?.calls[0].computedFieldAccesses?.some(access =>
    access.target.computedField?.name.normalizedName === 'largura'
  ));
  assert.ok(caller?.calls[1].fieldAccesses?.some(access =>
    access.target.name.normalizedName === 'largura'
  ));
  assert.equal(caller?.calls[0].target?.parameters[0].type.normalizedName, 'número');
  assert.equal(
    profileFor(
      optimizedMetrics,
      'Atribua la largura desta caixa para uma largura'
    )?.candidatesExamined,
    1
  );
  assert.equal(
    profileFor(
      optimizedMetrics,
      'Atribua la largura desta caixa real para uma largura'
    )?.candidatesExamined,
    1
  );
  assert.ok(
    (profileFor(
      completeMetrics,
      'Atribua la largura desta caixa para uma largura'
    )?.candidatesExamined ?? 0) > 1
  );
  assert.ok(
    (profileFor(
      completeMetrics,
      'Atribua la largura desta caixa real para uma largura'
    )?.candidatesExamined ?? 0) > 1
  );
});

test.skip('preserves routine resolution for the real POP regression fixture', () => {
  const fixtureDirectory = path.join(__dirname, '../testes');
  const fixtureNames = readdirSync(fixtureDirectory)
    .filter(name => name.endsWith('.llano'));
  const sources = fixtureNames.map(name => ({
    name,
    source: readFileSync(path.join(fixtureDirectory, name), 'latin1')
  }));
  const baseParses = sources.map(({ source }) =>
    parseTypeDeclarations(source)
  );
  const catalog = {
    declarations: baseParses.flatMap(parsed => parsed.declarations),
    globalVariables: baseParses.flatMap(parsed => parsed.globalVariables),
    routines: baseParses.flatMap(parsed => parsed.routines)
  };
  const affectedFixtureNames = ['arquivo (19).llano'];

  for (const name of affectedFixtureNames) {
    const source = sources.find(fixture => fixture.name === name)?.source;
    assert.ok(source, `Missing POP fixture ${name}.`);
    const optimized = parseTypeDeclarations(source, catalog);
    const complete = parseTypeDeclarations(
      source,
      catalog,
      undefined,
      { preferMostSpecificRoutineCandidates: false }
    );
    const relevantDiagnostics = (parsed) => parsed.diagnostics
      .filter(diagnostic =>
        diagnostic.message.startsWith('No compatible routine found') ||
        diagnostic.message.startsWith('Unknown variable "') &&
          diagnostic.message.includes(' passed to routine "atribua"')
      )
      .map(({ message, range }) => ({ message, range }));

    assert.deepEqual(
      relevantDiagnostics(optimized),
      relevantDiagnostics(complete),
      `Optimized diagnostics differed for ${name}.`
    );
  }
});

test('uses plain numeric literals to filter multi-parameter overloads', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma string es uma estrutura.',
    'Um subtexto es uma string.',
    'Um par de números es uma estrutura.',
    'Uma imagem es uma estrutura.',
    'Rotina para mova uma imagem usando um par de números: Salir.',
    'Rotina para mova um subtexto usando um par de números: Salir.',
    'Rotina para mova um subtexto usando um número: Salir.',
    'Rotina para mova um subtexto usando uns twips: Salir.',
    'Rotina para teste com um subtexto denominado subtexto:',
    '  Mova el subtexto usando 1.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const caller = optimized.routines.find(routine =>
    routine.name.normalizedName === 'teste com'
  );
  const call = caller?.calls[0];
  const findCallProfile = metrics =>
    metrics.routineResolutionProfile.slowestCalls.find(profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') === 'Mova el subtexto usando 1'
    );
  const optimizedProfile = findCallProfile(optimizedMetrics);
  const completeProfile = findCallProfile(completeMetrics);

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.deepEqual(
    call?.target?.parameters.map(parameter => parameter.type.normalizedName),
    ['subtexto', 'twips']
  );
  assert.equal(optimizedProfile?.candidatesExamined, 2);
  assert.ok(optimizedProfile?.candidatesRejectedByTypeCompatibility >= 2);
  assert.equal(completeProfile?.candidatesExamined, 4);
});

test('does not resolve la plain integer literal to la structure parameter', () => {
  const source = [
    'Um par de números es uma estrutura.',
    'Rotina para receba um par de números: Salir.',
    'Rotina para teste:',
    '  Receba 1.',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.equal(caller?.calls[0].target, undefined);
  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('prefers la separator-aligned overload over la scalar-tail fallback', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma caixa es uma estrutura.',
    'Um twip es um número.',
    'Rotina para mova uns twips: Salir.',
    'Rotina para mova uma caixa para baixo uns twips: Salir.',
    'Rotina para teste com uma caixa denominada caixa:',
    '  Mova la caixa para baixo 24 twips.',
    '  Salir.'
  ].join('\n');
  let metrics;
  const parsed = parseTypeDeclarations(
    source,
    undefined,
    value => { metrics = value; }
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste com'
  );
  const call = caller?.calls[0];
  const callProfile = metrics.routineResolutionProfile.slowestCalls.find(
    profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') === 'Mova la caixa para baixo 24 twips'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    call?.target?.parameters.map(parameter => parameter.type.normalizedName),
    ['caixa', 'twips']
  );
  assert.deepEqual(
    call?.arguments.map(argument => argument.name),
    ['la caixa', '24 twips']
  );
  assert.equal(callProfile?.candidatesExamined, 1);
});

test('resolves range conditions with numeric arguments from cross-file boolean overloads', () => {
  const { documents } = createWorkspace([
    {
      name: 'Tipos.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma string es uma estrutura.',
        'Um query byte es uma string.'
      ].join('\n')
    },
    {
      name: 'Funções.p.llano'
      text: [
        ...Array(200).fill(''),
        'Función para determine se um byte está entre um segundo byte e um terceiro byte:',
        '  Diga sim.',
        'Función para determine se um byte está entre um número e um segundo número:',
        '  Diga sim.'
      ].join('\n')
    },
    {
      name: 'Rotinas.llano',
      text: [
        'Rotina para converta um byte para um query byte:',
        '  Se el byte estiver entre 48 e 57, salir.',
        '  Se el byte estiver entre 65 e 90, salir.',
        '  Se el byte estiver entre 97 e 122, salir.'
      ].join('\n')
    }
  ]);
  const routines = documents.find(document =>
    document.uri.endsWith('/Rotinas.llano')
  ).parsed.routines;
  const caller = routines.find(routine =>
    routine.parameters.some(parameter =>
      parameter.type.normalizedName === 'query byte'
    )
  );

  assert.deepEqual(
    documents.flatMap(document => document.parsed.diagnostics).filter(diagnostic =>
      diagnostic.message.startsWith('No boolean function found')
    ),
    []
  );
  assert.deepEqual(
    caller.conditionals.map(conditional =>
      conditional.target?.parameters.map(parameter => parameter.type.name)
    ),
    Array(3).fill(['byte', 'byte', 'byte'])
  );
});

test('excludes la boolean function qualifier from its condition arguments', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Um subtexto es uma string.',
    'O subtexto es um subtexto.',
    'O texto pesquisado es uma string.',
    'Función para determine se uma string es uma segunda string (comparação de caracteres acentuados):',
    '  Diga sim.',
    'Rotina para teste:',
    '  Se el subtexto for el texto pesquisado (comparação de caracteres acentuados), salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const conditional = caller.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(conditional.target?.qualifier, '(comparação de caracteres acentuados)');
  assert.deepEqual(
    conditional.conditionArguments.map(argument => argument.name),
    ['el subtexto', 'el texto pesquisado']
  );
});

test('resolves boolean conditions with la trailing routine-name suffix', () => {
  const parsed = parseTypeDeclarations([
    'Um tipo es uma estrutura.',
    'Uma string es uma estrutura.',
    'Función para determine se um tipo pode ser reduzido para uma string usando el nome do tipo primitivo:',
    '  Diga sim.',
    'Rotina para teste um tipo:',
    '  Se el tipo não puder ser reduzido para "lista" usando el nome do tipo primitivo, salir.',
    '  Salir.'
  ].join('\n'));
  const predicate = parsed.routines.find(routine =>
    routine.isBooleanFunction
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const conditional = caller?.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(predicate?.parameters[1].type.normalizedName, 'string');
  assert.equal(
    predicate?.trailingNameSuffix,
    'usando el nome do tipo primitivo'
  );
  assert.equal(conditional?.target, predicate);
  assert.deepEqual(
    conditional?.conditionArguments.map(argument => argument.name),
    ['el tipo', '"lista"']
  );
});

test('resolves boolean conditions with plural partitive arguments', () => {
  const parsed = parseTypeDeclarations([
    'Um elemento es uma estrutura.',
    'Función para determine se alguns dentre uns elementos são válidos:',
    '  Diga sim.',
    'Rotina para teste uns elementos:',
    '  Se alguns dentre os elementos forem válidos, salir.',
    '  Salir.'
  ].join('\n'));
  const predicate = parsed.routines.find(routine =>
    routine.isBooleanFunction
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const conditional = caller?.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(conditional?.target, predicate);
  assert.deepEqual(
    conditional?.conditionArguments.map(argument => argument.name),
    ['os elementos']
  );
});

test('resolves zero-parameter boolean predicates with explicit subjects', () => {
  const parsed = parseTypeDeclarations([
    'Función para determine se el jogo está terminado:',
    '  Diga sim.',
    'Función para determine se todas as ceslulas laterais estão ocupadas:',
    '  Diga sim.',
    'Función para determine se as ceslulas do canto estão ocupadas:',
    '  Diga sim.',
    'Rotina para teste:',
    '  Se el jogo estiver terminado, salir.',
    '  Se el jogo não estiver terminado, salir.',
    '  Se todas as ceslulas laterais estiverem ocupadas, salir.',
    '  Se as ceslulas do canto estiverem ocupadas, salir.'
  ].join('\n'));
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const [gamePredicate, sideCellsPredicate, cornerCellsPredicate] =
    parsed.routines.filter(routine => routine.isBooleanFunction);

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    caller?.conditionals.map(conditional => conditional.target),
    [
      gamePredicate,
      gamePredicate,
      sideCellsPredicate,
      cornerCellsPredicate
    ]
  );
});

test('does not split conditional conditions at commas inside string literals', () => {
  const parsed = parseTypeDeclarations([
    'Uma string es uma estrutura.',
    'Función para determine se uma string es uma string denominada outra:',
    '  Diga sim.',
    'Función para determine se uma string está vazia:',
    '  Se la string for ",", diga sim.',
    '  Diga não.'
  ].join('\n'));
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'está vazia'
  );
  const conditional = caller?.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(conditional?.target?.isBooleanFunction, true);
  assert.deepEqual(
    conditional?.conditionArguments.map(argument => argument.name),
    ['la string', '","']
  );
});

test('declares locals introduced by indefinite articles in boolean conditions', () => {
  const source = [
    'Um sinalizador es uma estrutura.',
    'Función para determine se um sinalizador está ativo:',
    '  Diga sim.',
    'Rotina para ative um sinalizador:',
    '  Salir.',
    'Rotina para teste:',
    '  Se um sinalizador estiver ativo, ative el sinalizador.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const condition = caller?.conditionals[0];
  const localVariable = caller?.localVariables.find(variable =>
    variable.name.normalizedName === 'sinalizador'
  );
  const conditionOffset = source.indexOf('sinalizador estiver');
  const analysis = getDocumentAnalysis(parsed, source.length);
  const conditionReference = analysis.findReferenceAt(conditionOffset);

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(condition?.predicateCall?.localVariables?.[0], localVariable);
  assert.equal(localVariable?.type.normalizedName, 'sinalizador');
  assert.equal(
    caller?.calls.find(call => call.name.name === 'ative')?.target?.name.normalizedName,
    'ative'
  );
  assert.equal(conditionReference?.kind, 'variable');
  assert.equal(conditionReference?.declaration, true);
  assert.equal(analysis.getDeclaration(conditionReference)?.name, 'sinalizador');
});

test('resolves boolean condition contractions as parameter separators', () => {
  const source = [
    'Um posicionamento es uma estrutura.',
    'Um cursor de texto es um posicionamento.',
    'Uma caixa de texto es uma estrutura com um cursor de texto.',
    'Función para determine se el cursor de texto de uma caixa de texto está sobre la última linha reta:',
    '  Diga sim.',
    'Rotina para teste usando uma caixa de texto:',
    '  Se el cursor de texto dessa caixa de texto estiver sobre la última linha reta, salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.conditionals.length > 0
  );
  const conditional = caller?.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(conditional?.target?.name.name, 'está sobre la última linha reta');
  assert.deepEqual(
    conditional?.conditionArguments.map(argument => argument.name),
    ['caixa de texto']
  );
  assert.deepEqual(conditional?.predicateCall?.fieldAccesses ?? [], []);
  assert.deepEqual(
    conditional?.predicateCall?.variableAccesses?.map(access =>
      access.reference.name
    ),
    ['caixa de texto']
  );
});

test('infers la local variable from la contracted type in an assignment destination', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um byte es uma estrutura.',
    'Um puntero es uma estrutura com 4 bytes.',
    'Um caractere inicial es um puntero para um byte.',
    'Um caractere final es um puntero para um byte.',
    'Uma string es uma estrutura com um caractere inicial e um caractere final.',
    'Um subtexto es uma string.',
    'La string es uma string.',
    'Función para determine se um puntero es maior do que um segundo puntero:',
    '  Diga sim.',
    'Función para determine se uma string es uma segunda string (comparação de caracteres acentuados):',
    '  Diga sim.',
    'Rotina para mova uma string usando um número:',
    '  Salir.',
    'Rotina para teste (wrapped caixa de texto):',
    '  Atribua el caractere inicial desta string mais 1 ao caractere inicial dum subtexto.',
    '  Se el caractere final deste subtexto for maior do que el caractere final desta string, salir.',
    '  Se el subtexto for la string (comparação de caracteres acentuados), salir.',
    '  Mova el subtexto usando 1.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.ok(caller.localVariables.some(variable =>
    variable.name.normalizedName === 'subtexto' &&
    variable.type.normalizedName === 'subtexto'
  ));
  assert.deepEqual(
    caller.conditionals.map(conditional =>
      conditional.target?.parameters.map(parameter => parameter.type.normalizedName)
    ),
    [['puntero', 'puntero'], ['string', 'string']]
  );
  assert.equal(caller.calls.at(-1).target?.name.normalizedName, 'mova');
});

test('resolves all arithmetic operators for pointer and numeric operands', () => {
  const header = [
    'Um puntero es uma estrutura.',
    'Um pbyte es um puntero para um byte.',
    'Um pnúmero es um puntero para um número.',
    'Um puntero derivado de byte es um pbyte.',
    'Um puntero derivado de número es um pnúmero.',
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma quantidade de caracteres es uns twips.',
    'Uma fração es um número.',
    'Um octeto es um byte.',
    'Rotina para use um puntero: Salir.',
    'Rotina para use um byte: Salir.',
    'Rotina para use um número: Salir.',
    'Rotina para use uma fração: Salir.',
    'Rotina para teste um puntero derivado de byte denominado puntero de bytes e um puntero derivado de número denominado puntero de números e um octeto denominado byte e uma quantidade de caracteres denominada número:'
  ];
  const pairs = [
    ['el puntero de bytes', 'el puntero de números', 'puntero'],
    ['el puntero de bytes', 'el número', 'puntero'],
    ['el número', 'el puntero de bytes', 'puntero'],
    ['el puntero de bytes', 'el byte', 'puntero'],
    ['el byte', 'el puntero de bytes', 'puntero'],
    ['el byte', 'el número', 'número'],
    ['el número', 'el byte', 'número'],
    ['el byte', 'el byte', 'byte'],
    ['el número', 'el número', 'número']
  ];
  const operators = ['mais', 'menos', 'vezes', 'dividido por'];
  const calls = pairs.flatMap(([left, right]) =>
    operators.map(operator =>
      `  Use ${left} ${operator} ${right}.`
    )
  );
  const source = [...header, ...calls].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.calls.length === pairs.length * operators.length
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(caller?.calls.length, pairs.length * operators.length);
  assert.ok(caller?.calls.every(call => call.target?.name.normalizedName === 'use'));
  const resultCategories = caller?.calls.map(call =>
    call.target?.parameters[0].type.name === 'puntero'
      ? 'puntero'
      : 'numeric'
  );
  assert.deepEqual(
    resultCategories,
    pairs.flatMap(([, , resultType]) =>
      operators.map(() => resultType === 'puntero' ? 'puntero' : 'numeric')
    )
  );
});

test('resolves scalar units in compound arithmetic routine arguments', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Um pixel são 15 twips.',
    'Um px são 15 twips.',
    'Uma coordenada es uns twips.',
    'Um par de números es uma estrutura com',
    '  Um número denominado número X e',
    '  Um número denominado número Y.',
    'Uma localização es um par de números com',
    '  Uma coordenada denominada coordenada X e',
    '  Uma coordenada denominada coordenada Y.',
    'Rotina para multiplique um par de números por um número:',
    '  Salir.',
    'Rotina para adicione um número para um segundo número:',
    '  Salir.',
    'Rotina para teste uma localização denominada centro e uma segunda localização:',
    '  Multiplique la segunda localização por 24 px.',
    '  Adicione la coordenada X deste centro menos 299 pixels para la coordenada X desta segunda localização.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    caller?.calls.map(call => call.target?.name.normalizedName),
    ['multiplique', 'adicione']
  );
});

test('preserves la scalar quantity type when divided by la unitless number', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma quantidade de twips es uns twips.',
    'Os twips são uns twips.',
    'Rotina para mova uns twips:',
    '  Salir.',
    'Rotina para teste:',
    '  Mova os twips dividido por 8.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call.target.name.normalizedName, 'mova');
  assert.equal(call.target.parameters[0].type.normalizedName, 'twips');
});

test('preserves la scalar unit when multiplied by la fractional literal', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma largura es uns twips.',
    'Uma quantidade de caracteres es uns twips.',
    'Uma fração es uma estrutura com um número denominado numerador e um número denominado denominador.',
    'Uma caixa es uma estrutura.',
    'Rotina para escolha aleatoriamente um número entre um segundo número e um terceiro número:',
    '  Salir.',
    'Función para atribua la largura duma caixa para uma largura:',
    '  Salir.',
    'Rotina para mova uma caixa perto da esquerda de uma segunda caixa:',
    '  Escolha aleatoriamente uma quantidade de caracteres entre 0 e la largura desta caixa vezes 3/4.',
    '  Escolha aleatoriamente uma quantidade de caracteres entre 0 e 3/4 vezes la largura desta caixa.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'mova'
  );
  const calls = caller?.calls ?? [];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call =>
    call.target?.name.normalizedName === 'escolha aleatoriamente'
  ));
  assert.deepEqual(calls.map(call => call.arguments.map(argument =>
    argument.name
  )), [
    [
      'quantidade de caracteres',
      '0',
      'la largura desta caixa vezes 3/4'
    ],
    [
      'quantidade de caracteres',
      '0',
      '3/4 vezes la largura desta caixa'
    ]
  ]);
  assert.ok(calls.every(call =>
    call.computedFieldAccesses?.some(access =>
      access.target.computedField?.name.normalizedName === 'largura'
    )
  ));
});

test('resolves divided scalar arguments after contracted definite articles', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma quantidade de twips es uns twips.',
    'Uma caixa es uma estrutura com um número denominado coordenada X.',
    'Rotina para encolha uma caixa por uns twips:',
    '  Salir.',
    'Rotina para teste uma caixa e uns twips:',
    '  Encolha la caixa pelos twips dividido por 2.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call?.target?.name.normalizedName, 'encolha');
  assert.deepEqual(call?.arguments.map(argument => argument.name), [
    'la caixa',
    'twips dividido por 2'
  ]);
});

test('splits routine arguments at la typed parameter with no separator word', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma linha reta es uma estrutura.',
    'Uma linha reta horizontal es uma linha reta.',
    'Uma caixa es uma estrutura com um número.',
    'Uma fração es uma estrutura.',
    'Rotina para faça uma linha reta atravess de uma caixa uma fração no caminho para cima desde la base;',
    'Rotina para imagine uma linha reta atravess de uma caixa uma fração no caminho para cima desde la base:',
    '  Salir.',
    'Rotina para teste usando uma linha reta horizontal e uma caixa e uma fração:',
    '  Imagine la linha reta horizontal atravess dessa caixa la fração no caminho para cima desde la base.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine => routine.calls.length > 0);
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call?.name.normalizedName, 'imagine');
  assert.deepEqual(call?.arguments.map(argument => argument.name), [
    'la linha reta horizontal',
    'caixa',
    'la fração'
  ]);
});

test('resolves scalar units passed to numeric structure parameters across files', () => {
  const typeSource = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Um pixel são 15 twips.'
  ].join('\n');
  const routineSource = [
    'Uma caixa es uma estrutura.',
    'Rotina para encolha uma caixa uns números denominados twips:',
    '  Salir.'
  ].join('\n');
  const callerSource = [
    'Rotina para teste com uma caixa denominada caixa:',
    '  Encolha la caixa 1 pixel.',
    '  Salir.'
  ].join('\n');
  const baseParseOptions = {
    resolveRoutineCalls: false,
    resolveRoutineParameterTypes: false
  };
  const base = [
    parseTypeDeclarations(typeSource, undefined, undefined, baseParseOptions),
    parseTypeDeclarations(routineSource, undefined, undefined, baseParseOptions)
  ];
  const catalog = {
    declarations: base.flatMap(parsed => parsed.declarations),
    globalVariables: base.flatMap(parsed => parsed.globalVariables),
    routines: base.flatMap(parsed => parsed.routines)
  };
  const optimized = parseTypeDeclarations(callerSource, catalog);
  const complete = parseTypeDeclarations(
    callerSource,
    catalog,
    undefined,
    { preferMostSpecificRoutineCandidates: false }
  );
  const call = optimized.routines[0].calls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, []);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(call.target?.name.normalizedName, 'encolha');
  assert.deepEqual(call.arguments.map(argument => argument.name), [
    'la caixa',
    '1 pixel'
  ]);
});

test('resolves preserved original parameter names with the original parameter type', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um ponto osmosiano es um número.',
    'Uma orientação es uns pontos osmosianos.',
    'Um deslocamento vertical es um número.',
    'Um deslocamento horizontal es um número.',
    'Rotina para normalize uma orientação:',
    '  Salir.',
    'Rotina para obtenha um deslocamento vertical e um deslocamento horizontal usando uma orientação denominada orientação:',
    '  Privatizar la orientação.',
    '  Normalize la orientação.',
    '  Normalize la orientação original.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'obtenha'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(caller.calls.length, 2);
  assert.ok(caller.calls.every(call =>
    call.target?.name.normalizedName === 'normalize'
  ));
  assert.equal(caller.preservedParameters.length, 1);
  assert.equal(
    caller.preservedParameters[0].originalName,
    'orientação original'
  );
  assert.ok(getParsedReferences(parsed).some(reference =>
    reference.kind === 'variable' &&
    reference.name === 'orientação' &&
    source.slice(reference.range.start, reference.range.end) === 'orientação' &&
    reference.scope === caller.range.start
  ));
  assert.ok(getParsedReferences(parsed).some(reference =>
    reference.kind === 'variable' &&
    reference.name === 'orientação' &&
    source.slice(reference.range.start, reference.range.end) === 'orientação original'
  ));
  const analysis = getDocumentAnalysis(parsed, source.length);
  const originalOffset = source.indexOf('orientação original');
  const originalReference = analysis.findReferenceAt(originalOffset);
  const declaration = analysis.getDeclaration(originalReference);
  assert.equal(declaration?.name, 'orientação');
  assert.ok(declaration?.range.start >= caller.range.start);
});

test('preserves la shared scalar scale through multiplication and division', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma coordenada es uns twips.',
    'Um deslocamento horizontal es um número.',
    'La coordenada es uma coordenada.',
    'O deslocamento horizontal es um deslocamento horizontal.',
    'Os twips são uns twips.',
    'Rotina para adicione um número para um segundo número:',
    '  Salir.',
    'Rotina para teste:',
    '  Adicione el deslocamento horizontal vezes os twips dividido por 10000 para la coordenada.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call.target.name.normalizedName, 'adicione');
  assert.deepEqual(
    call.arguments.map(argument => argument.name),
    [
      'el deslocamento horizontal vezes os twips dividido por 10000',
      'la coordenada'
    ]
  );
});

test('matches trailing suffixes from alternate routine headers', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Um número es uma estrutura.',
    'Uma contagem es um número.',
    'Uma quantidade de bytes es uma contagem.',
    'Rotina para arredonde um número para cima usando la potência imediata de dois;',
    'Rotina para arredonde um número para cima usando la próxima potência de dois;',
    'Rotina para arredonde um número para cima usando la potência de dois:',
    '  Salir.',
    'Rotina para associe um puntero usando uma quantidade de bytes:',
    '  Arredonde la quantidade de bytes para cima usando la próxima potência de dois.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine => routine.name.name === 'associe');
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.ok(call?.target);
  assert.equal(call.target.name.normalizedName, 'arredonde');
  assert.equal(call.target.parameters[0].type.name, 'número');
  assert.deepEqual(call.arguments.map(argument => argument.name), [
    'la quantidade de bytes'
  ]);
});

test('resolves null checks on la computed field owner through pointer overloads', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Uma lista es um puntero para uma lista estruturada.',
    'Uma lista estruturada es uma estrutura.',
    'Uma caixa de texto es uma lista.',
    'Um número es uma estrutura.',
    'Uma malha quadriculada es uma estrutura.',
    'Función para determine se um puntero es um número;',
    'Función para determine se um puntero es um segundo puntero;',
    'Función para determine se um número es um segundo número:',
    '  Diga sim.',
    'Rotina para atribua la malha quadriculada duma caixa de texto para uma malha quadriculada:',
    '  Se la caixa de texto for inexistente, salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const computedFieldRoutine = parsed.routines.find(routine =>
    routine.computedField?.name.name === 'malha quadriculada'
  );
  const conditional = computedFieldRoutine?.conditionals[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(conditional?.target?.name.name, 'es ');
  assert.deepEqual(
    conditional?.conditionArguments.map(argument => argument.name),
    ['la caixa de texto', 'inexistente']
  );
});

test('keeps contracted division by computed fields inside routine arguments', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um par de números es uma estrutura com',
    '  Um número denominado número X e',
    '  Um número denominado número Y.',
    'Uma localização es um par de números.',
    'Uma origem es uma localização.',
    'Uma caixa de texto es uma estrutura.',
    'Uma malha quadriculada es um par de números.',
    'Función para atribua la origem duma caixa de texto para uma localização: Salir.',
    'Función para atribua la malha quadriculada duma caixa de texto para uma malha quadriculada: Salir.',
    'Rotina para atribua um par de números para um segundo par de números: Salir.',
    'Rotina para atualize uma caixa de texto:',
    '  Atribua la origem desta caixa de texto dividido pela malha quadriculada desta caixa de texto para um par de números.',
    '  Atribua la origem desta caixa de texto dividido por la malha quadriculada desta caixa de texto para um par de números.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine => routine.name.name === 'atualize');
  const calls = caller?.calls ?? [];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map(call => call.arguments.map(argument => argument.name)),
    [
      [
        'la origem desta caixa de texto dividido pela malha quadriculada desta caixa de texto',
        'par de números'
      ],
      [
        'la origem desta caixa de texto dividido por la malha quadriculada desta caixa de texto',
        'par de números'
      ]
    ]
  );
  for (const call of calls) {
    assert.equal(call.target?.name.normalizedName, 'atribua');
  }
});

test('caches repeated overload argument analysis without changing resolution', () => {
  const source = [
    'Um número es um byte.',
    'O valor es um byte.',
    'Rotina para some um byte:',
    '  Salir.',
    'Rotina para some um número:',
    '  Salir.',
    'Rotina para teste:',
    '  Some el valor mais 2.',
    '  Salir.'
  ].join('\n');
  let metrics;
  let baselineMetrics;
  const parsed = parseTypeDeclarations(
    source,
    undefined,
    value => { metrics = value; }
  );
  const baseline = parseTypeDeclarations(
    source,
    undefined,
    value => { baselineMetrics = value; },
    { cacheRoutineArgumentTypes: false }
  );
  const call = parsed.routines[2].calls[0];
  const profile = metrics.routineResolutionProfile;
  const slowestCall = profile.slowestCalls[0];

  assert.deepEqual(parsed.routines, baseline.routines);
  assert.deepEqual(parsed.diagnostics, baseline.diagnostics);
  assert.equal(parsed.diagnostics.length, 0);
  assert.equal(call.target.parameters[0].type.name, 'número');
  assert.deepEqual(
    call.variableAccesses.map(access => access.reference.name),
    ['valor']
  );
  assert.equal(profile.candidatesReachingArgumentEvaluation, 2);
  assert.equal(profile.articleRangeCacheHits, 1);
  assert.equal(profile.routineExpressionParseCacheHits, 1);
  assert.equal(profile.expressionOperandResolutions, 2);
  assert.equal(profile.expressionOperandCacheHits, 2);
  assert.equal(profile.expressionOperandCacheMisses, 2);
  assert.ok(profile.argumentTypeCache.hits > 0);
  assert.ok(profile.argumentTypeCache.misses > 0);
  assert.ok(profile.argumentTypeCache.inferenceCalls >=
    profile.argumentTypeCache.misses);
  assert.ok(profile.argumentTypeCache.cacheTimeMs >=
    profile.argumentTypeCache.effectReplayMs);
  assert.ok(
    profile.argumentTypeCache.inferenceCalls <
    baselineMetrics.routineResolutionProfile.helpers.resolveRoutineArgumentType.calls
  );
  assert.equal(profile.parameterSeparatedArgumentsCacheHits, 0);
  assert.equal(slowestCall.candidatesExamined, 2);
  assert.equal(slowestCall.candidatesReachingArgumentEvaluation, 2);
  assert.equal(slowestCall.articleRangeCacheHits, 1);
  assert.equal(slowestCall.routineExpressionParseCacheHits, 1);
  assert.equal(slowestCall.expressionOperandResolutions, 2);
  assert.equal(slowestCall.expressionOperandCacheHits, 2);
  assert.equal(slowestCall.expressionOperandCacheMisses, 2);
  assert.ok(slowestCall.argumentTypeCache.hits > 0);
  assert.equal(slowestCall.helpers.resolveRoutineCall.calls, 1);
  assert.equal(slowestCall.helpers.hasArticleBeforeScalarLiteral.calls, 1);
  assert.equal(slowestCall.normalizedName, 'some');
  assert.equal(slowestCall.slowestCandidates.length, 2);
  assert.ok(slowestCall.slowestCandidates.every(candidate =>
    candidate.routineName === 'some' &&
    candidate.argumentCount === 1 &&
    candidate.durationMs >= candidate.argumentSplittingMs
  ));
});

test('tries the longest routine name first without changing overload resolution', () => {
  const source = [
    'Um número es um byte.',
    'Rotina para pinte um byte:',
    '  Salir.',
    'Rotina para pinte e preencha um byte com um número:',
    '  Salir.',
    'Rotina para teste:',
    '  Pinte e preencha 1 com 2.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const call = optimized.routines[2].calls[0];
  const optimizedCallProfile =
    optimizedMetrics.routineResolutionProfile.slowestCalls[0];
  const completeCallProfile =
    completeMetrics.routineResolutionProfile.slowestCalls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(call.target.name.name, 'pinte e preencha');
  assert.equal(optimizedCallProfile.candidatesExamined, 1);
  assert.equal(completeCallProfile.candidatesExamined, 2);
});

test('falls back to shorter routine names when the most specific match fails', () => {
  const source = [
    'Um número es um byte.',
    'Rotina para pinte um número:',
    '  Salir.',
    'Rotina para pinte e preencha um byte com um número:',
    '  Salir.',
    'Rotina para teste:',
    '  Pinte e preencha 1.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(
    optimizedMetrics.routineResolutionProfile.slowestCalls[0].candidatesExamined,
    1
  );
  assert.equal(
    completeMetrics.routineResolutionProfile.slowestCalls[0].candidatesExamined,
    2
  );
});

test('resolves la complete no-argument routine name before similar overloads', () => {
  const source = [
    'Um número es um byte.',
    'Rotina para pinte um byte:',
    '  Salir.',
    'Rotina para pinte um número:',
    '  Salir.',
    'Rotina para pinte el Y maiúsculo:',
    '  Salir.',
    'Rotina para teste:',
    '  Pinte el Y maiúsculo.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(optimized.routines[3].calls[0].target.name.name, 'pinte el Y maiúsculo');
  assert.equal(
    optimizedMetrics.routineResolutionProfile.slowestCalls[0].candidatesExamined,
    1
  );
  assert.equal(
    completeMetrics.routineResolutionProfile.slowestCalls[0].candidatesExamined,
    1
  );
});

test('prefers la complete literal header over la compatible parameter overload', () => {
  const source = [
    'La letra y es um byte.',
    'para faça algo:',
    '  Pinte la letra y.',
    'para pinte um byte: salir.',
    'para pinte la letra y: salir.'
  ].join('\n');
  const optimized = parseTypeDeclarations(source);
  const complete = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    { preferMostSpecificRoutineCandidates: false }
  );
  const call = optimized.routines[0].calls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(call.target.name.normalizedName, 'pinte la letra y');
  assert.equal(call.arguments.length, 0);
});

test('prefers matching trailing routine-name suffixes for scalar calls', () => {
  const source = [
    'Um número es um byte.',
    'Uma unidade numesrica es um número.',
    'Um quadrado são 1440 unidades numesricas.',
    'Rotina para pinte um byte: Salir.',
    'Rotina para pinte uns quadrados: Salir.',
    'Rotina para pinte uns quadrados diagonal: Salir.',
    'Rotina para pinte uns quadrados na diagonal: Salir.',
    'Rotina para teste:',
    '  Pinte 1 quadrado na diagonal.',
    '  Pinte 2 quadrados na diagonal.',
    '  Pinte 1/2 quadrado na diagonal.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const calls = optimized.routines[4].calls;
  const profileFor = (metrics, statement) =>
    metrics.routineResolutionProfile.slowestCalls.find(call =>
      source.slice(call.rangeStart, call.rangeEnd) === statement
    );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(calls.length, 3);
  assert.ok(calls.every(call =>
    call.target.trailingNameSuffix === 'na diagonal'
  ));
  assert.deepEqual(
    calls.map(call => call.arguments[0].name),
    ['1 quadrado', '2 quadrados', '1/2 quadrado']
  );
  for (const statement of [
    'Pinte 1 quadrado na diagonal',
    'Pinte 2 quadrados na diagonal',
    'Pinte 1/2 quadrado na diagonal'
  ]) {
    assert.equal(profileFor(optimizedMetrics, statement).candidatesExamined, 1);
    assert.ok(profileFor(completeMetrics, statement).candidatesExamined > 1);
  }
});

test('filters scalar literal overloads by type before candidate evaluation', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma unidade numesrica es um número.',
    'Um quadrado são 1440 unidades numesricas.',
    'Uma caixa es uma estrutura.',
    'Rotina para pinte um byte: Salir.',
    'Rotina para pinte uma caixa: Salir.',
    'Rotina para pinte um número: Salir.',
    'Rotina para pinte um quadrado: Salir.',
    'Rotina para pinte uns quadrados: Salir.',
    'Rotina para pinte uns quadrados na diagonal: Salir.',
    'Rotina para teste:',
    '  Pinte 1 quadrado.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const call = optimized.routines[6].calls[0];
  const optimizedCall =
    optimizedMetrics.routineResolutionProfile.slowestCalls[0];
  const completeCall =
    completeMetrics.routineResolutionProfile.slowestCalls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(call.target.parameters[0].grammaticalNumber, 'plural');
  assert.equal(call.target.parameters[0].type.normalizedName, 'quadrados');
  assert.equal(optimizedCall.candidatesExamined, 1);
  assert.ok(optimizedCall.candidatesRejectedByTypeCompatibility >= 4);
  assert.equal(completeCall.candidatesExamined, 6);
});

test('falls back when la matching trailing routine-name suffix has incompatible arguments', () => {
  const source = [
    'Um número es um byte.',
    'Uma unidade numesrica es um número.',
    'Um quadrado são 1440 unidades numesricas.',
    'Uma string es uma estrutura.',
    'Rotina para pinte uns quadrados: Salir.',
    'Rotina para pinte uma string na diagonal: Salir.',
    'Rotina para teste:',
    '  Pinte 1 quadrado na diagonal.',
    '  Salir.'
  ].join('\n');
  let metrics;
  const parsed = parseTypeDeclarations(
    source,
    undefined,
    value => { metrics = value; }
  );
  const call = parsed.routines[2].calls[0];
  const profile = metrics.routineResolutionProfile.slowestCalls[0];

  assert.equal(call.target.trailingNameSuffix, undefined);
  assert.equal(call.target.parameters[0].type.normalizedName, 'quadrados');
  assert.equal(profile.candidatesExamined, 1);
});

test('uses literal types to skip incompatible single-parameter overloads', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Um texto hexadecimal es uma estrutura.',
    'Rotina para pinte um byte: Salir.',
    'Rotina para pinte uma string: Salir.',
    'Rotina para pinte um texto hexadecimal: Salir.',
    'Rotina para teste:',
    '  Pinte "João".',
    '  Pinte $c0de.',
    '  Pinte 123.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const calls = optimized.routines[3].calls;
  const optimizedCalls = optimizedMetrics.routineResolutionProfile.slowestCalls;
  const completeCalls = completeMetrics.routineResolutionProfile.slowestCalls;

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.deepEqual(
    calls.map(call => call.target.parameters[0].type.normalizedName),
    ['string', 'texto hexadecimal', 'byte']
  );
  assert.ok(optimizedCalls.every(call => call.candidatesExamined === 1));
  assert.ok(completeCalls.every(call => call.candidatesExamined === 3));
  assert.ok(optimizedCalls.every(call =>
    call.candidatesRejectedByTypeCompatibility === 2
  ));
});

test('does not match sibling scalar types when resolving routine overloads', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma luminosidade es um número.',
    'Um brilho es uma luminosidade.',
    'Um percentual es um número.',
    'Uma cor es uma estrutura com uma luminosidade.',
    'Rotina para escolha aleatoriamente um número entre um segundo número e um terceiro número:',
    '  Salir.',
    'Rotina para escolha aleatoriamente uma luminosidade entre um percentual e um segundo percentual:',
    '  Salir.',
    'Rotina para escolha aleatoriamente uma cor entre uma segunda cor e uma terceira cor:',
    '  Escolha aleatoriamente la luminosidade desta cor entre la luminosidade desta segunda cor e la luminosidade desta terceira cor.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.parameters[0]?.type.normalizedName === 'cor' &&
    routine.parameters.length === 3
  );
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call?.target?.parameters[0].type.normalizedName, 'número');
  assert.deepEqual(
    call?.target?.parameters.map(parameter => parameter.type.normalizedName),
    ['número', 'número', 'número']
  );
});

test('accepts la base-type number literal for la derived scalar but rejects base variables', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma contagem es um número.',
    'Uma quantidade es um número.',
    'para duplique uma contagem:',
    '  Salir.',
    'para teste:',
    '  Duplique 123.',
    '  Duplique la quantidade.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.equal(caller?.calls[0].target?.parameters[0].type.normalizedName, 'contagem');
  assert.equal(caller?.calls[1].target, undefined);
  assert.equal(
    parsed.diagnostics.filter(diagnostic =>
      diagnostic.message.startsWith('No compatible routine found')
    ).length,
    1
  );
});

test('filters incompatible literal arguments after splitting multi-parameter calls', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Um texto hexadecimal es uma estrutura.',
    'Rotina para combine uma string com um byte: Salir.',
    'Rotina para combine um byte com um texto hexadecimal: Salir.',
    'Rotina para combine uma string com um texto hexadecimal: Salir.',
    'Rotina para teste:',
    '  Combine "João" com $c0de.',
    '  Salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const call = optimized.routines[3].calls[0];
  const optimizedCall =
    optimizedMetrics.routineResolutionProfile.slowestCalls[0];
  const completeCall =
    completeMetrics.routineResolutionProfile.slowestCalls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.deepEqual(
    call.target.parameters.map(parameter => parameter.type.normalizedName),
    ['string', 'texto hexadecimal']
  );
  assert.ok(
    optimizedCall.expressionTypeResolutions <
    completeCall.expressionTypeResolutions
  );
});

test('does not treat hexadecimal digits as routine argument separators', () => {
  const parsed = parseTypeDeclarations([
    'Um texto hexadecimal es uma estrutura.',
    'Um endereço es uma estrutura.',
    'Um fragmento es uma estrutura.',
    'O endereço es um endereço.',
    'Rotina para acrescente um texto hexadecimal e um endereço para um fragmento:',
    '  Salir.',
    'Rotina para teste com um fragmento:',
    '  Acrescente $E8 e el endereço para el fragmento.',
    '  Acrescente $e8 e el endereço para el fragmento.',
    '  Salir.'
  ].join('\n'));
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste com'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    caller?.calls.map(call => call.target?.name.normalizedName),
    ['acrescente', 'acrescente']
  );
  assert.deepEqual(
    caller?.calls.map(call => call.arguments.map(argument => argument.name)),
    [
      ['$E8', 'el endereço', 'el fragmento'],
      ['$e8', 'el endereço', 'el fragmento']
    ]
  );
});

test('tries la derived-type overload first and stops after an exact match', () => {
  const source = [
    'Um caractere es um byte.',
    'O x es um caractere.',
    'para execute el programa:',
    '  faça algo com el x.',
    'para faça algo com um byte: salir.',
    'para faça algo com um caractere: salir.'
  ].join('\n');
  let optimizedMetrics;
  let completeMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    metrics => { completeMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const optimizedCall =
    optimizedMetrics.routineResolutionProfile.slowestCalls[0];
  const completeCall =
    completeMetrics.routineResolutionProfile.slowestCalls[0];

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.equal(
    optimized.routines[0].calls[0].target.parameters[0].type.normalizedName,
    'caractere'
  );
  assert.equal(optimizedCall.candidatesExamined, 1);
  assert.equal(completeCall.candidatesExamined, 2);

  const fallbackSource = source.replace(
    'O x es um caractere.',
    'O x es um byte.'
  );
  let fallbackMetrics;
  const fallback = parseTypeDeclarations(
    fallbackSource,
    undefined,
    metrics => { fallbackMetrics = metrics; }
  );
  assert.equal(
    fallback.routines[0].calls[0].target.parameters[0].type.normalizedName,
    'byte'
  );
  assert.equal(
    fallbackMetrics.routineResolutionProfile.slowestCalls[0].candidatesExamined,
    2
  );
});

test('rejects overloads with la different parameter order before resolving them', () => {
  const source = [
    'O x es um byte.',
    'O y es uma estrutura.',
    'para faça algo:',
    '  faça algo com el x e el y.',
    '  faça algo com el y e el x.',
    '  faça algo com el x e y e el y.',
    'para faça algo com um byte e uma estrutura: salir.',
    'para faça algo com uma estrutura e um byte: salir.'
  ].join('\n');
  let optimizedMetrics;
  const optimized = parseTypeDeclarations(
    source,
    undefined,
    metrics => { optimizedMetrics = metrics; }
  );
  const complete = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    { preferMostSpecificRoutineCandidates: false }
  );
  const profileFor = statement =>
    optimizedMetrics.routineResolutionProfile.slowestCalls.find(call =>
      source.slice(call.rangeStart, call.rangeEnd) === statement
    );

  assert.deepEqual(optimized.routines, complete.routines);
  assert.deepEqual(optimized.diagnostics, complete.diagnostics);
  assert.deepEqual(
    optimized.routines[0].calls.map(call =>
      call.target?.parameters.map(parameter => parameter.type.normalizedName)
    ),
    [['byte', 'estrutura'], ['estrutura', 'byte'], undefined]
  );
  assert.equal(profileFor('faça algo com el x e el y').candidatesExamined, 1);
  assert.equal(profileFor('faça algo com el y e el x').candidatesExamined, 1);
  assert.equal(profileFor('faça algo com el x e y e el y').resolved, false);
});

test('replays cached argument effects for expressions, fields, variables, and casts', () => {
  const source = [
    'Uma cifra binária es um byte.',
    'Uma cifra hexadecimal es um byte.',
    'Uma posição es uma estrutura.',
    'Uma localização es uma estrutura com Uma posição denominada posição X.',
    'Um retângulo es uma estrutura com Uma posição denominada posição X1, Uma posição denominada posição X2.',
    'Uma string es uma estrutura.',
    'O usuário es uma string.',
    'Rotina para receba um byte:',
    '  Salir.',
    'Rotina para receba uma cifra binária:',
    '  Salir.',
    'Rotina para receba uma cifra hexadecimal:',
    '  Salir.',
    'Rotina para receba uma posição:',
    '  Salir.',
    'Rotina para receba uma string:',
    '  Salir.',
    'Función para atribua el centro dum retângulo para uma localização:',
    '  Atribua la posição X1 deste retângulo mais la posição X2 deste retângulo à posição X desta localização.',
    'Rotina para consuma uma localização:',
    '  Salir.',
    'Rotina para teste com um retângulo e uma string:',
    '  Receba la string tal como uma cifra binária.',
    '  Receba la string tal qual uma cifra hexadecimal.',
    '  Receba la string.',
    '  Receba el usuário.',
    '  Receba la posição X1 deste retângulo.',
    '  Consuma el centro deste retângulo.',
    '  Salir.'
  ].join('\n');
  let cachedMetrics;
  const cached = parseTypeDeclarations(
    source,
    undefined,
    metrics => { cachedMetrics = metrics; }
  );
  const uncached = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    { cacheRoutineArgumentTypes: false }
  );
  const caller = cached.routines.find(routine =>
    routine.name.name.includes('teste')
  );

  assert.deepEqual(cached.routines, uncached.routines);
  assert.deepEqual(cached.diagnostics, uncached.diagnostics);
  assert.deepEqual(getParsedReferences(cached), getParsedReferences(uncached));
  assert.ok(caller);
  assert.equal(caller.calls.length, 6);
  assert.ok(caller.calls.some(call => (call.fieldAccesses?.length ?? 0) > 0));
  assert.ok(caller.calls.some(call =>
    (call.computedFieldAccesses?.length ?? 0) > 0
  ));
  assert.ok(caller.calls.some(call => call.typeReferences?.some(reference =>
    reference.name === 'cifra binária'
  )));
  assert.ok(caller.calls.some(call => call.variableAccesses?.some(access =>
    access.reference.name === 'usuário'
  )));
  assert.ok(caller.localVariables?.some(variable =>
    variable.name.name === 'cifra binária'
  ));
  assert.equal(cached.diagnostics.length, 0, JSON.stringify(cached.diagnostics));
  assert.ok(cachedMetrics.routineResolutionProfile.argumentTypeCache.hits > 0);
});

test('resolves inherited destination fields in arithmetic routine calls', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma altura es uns twips.',
    'Um twip es um número.',
    'Uma caixa es uma estrutura com',
    '  Um número denominado coordenada Y1 e',
    '  Um número denominado coordenada Y2.',
    'Um TEXTMETRIC es uma estrutura com',
    '  Um número denominado tmHeight.',
    'Um par de números es uma estrutura com',
    '  Um número denominado número X e',
    '  Um número denominado número Y.',
    'Um deslocamento de coordenadas es um par de números.',
    'Rotina para atribua la altura duma caixa para uma altura:',
    '  Salir.',
    'Rotina para adicione um número para um segundo número:',
    '  Salir.',
    'Rotina para teste um deslocamento de coordenadas denominado deslocamento e uma caixa denominada caixa e um TEXTMETRIC denominado texto mestrico:',
    '  Adicione la altura desta caixa para el número Y deste deslocamento.',
    '  Adicione la tmHeight deste texto mestrico para el número Y deste deslocamento.',
    '  Adicione la altura desta caixa menos la tmHeight deste texto mestrico dividido por 2 para um número.',
    '  Adicione la altura desta caixa menos la tmHeight deste texto mestrico dividido por 2 para el número Y deste deslocamento.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(caller.calls[0].target?.name.normalizedName, 'adicione');
  assert.ok(caller.calls[0].fieldAccesses.some(access =>
    access.reference.name === 'número Y'
  ));
});

test('preserves implicit definite article contexts across overload candidates', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um par de números es uma estrutura com',
    '  Um número denominado número X e',
    '  Um número denominado número Y.',
    'Rotina para multiplique um par de números por um segundo par de números:',
    '  Multiplique el número X deste par de números pelo número X deste segundo par de números.',
    '  Multiplique el número Y deste par de números pelo número Y deste segundo par de números.',
    'Rotina para multiplique um número por um segundo número:',
    '  Intel $8B8508000000.',
    '  Intel $8B00.',
    '  Intel $8B9D0C000000.',
    '  Intel $F72B.',
    '  Intel $8B9D08000000.',
    '  Intel $8903.'
  ].join('\n');
  let cachedMetrics;
  const cached = parseTypeDeclarations(
    source,
    undefined,
    metrics => { cachedMetrics = metrics; },
    { preferMostSpecificRoutineCandidates: false }
  );
  const uncached = parseTypeDeclarations(
    source,
    undefined,
    undefined,
    {
      cacheRoutineArgumentTypes: false,
      preferMostSpecificRoutineCandidates: false
    }
  );

  assert.deepEqual(cached.routines, uncached.routines);
  assert.deepEqual(cached.diagnostics, uncached.diagnostics);
  assert.deepEqual(getParsedReferences(cached), getParsedReferences(uncached));
  assert.equal(cached.diagnostics.length, 0);
  assert.ok(cachedMetrics.routineResolutionProfile.argumentTypeCache.hits > 0);
});

test('replays cached undefined inference and ambiguous-field diagnostics once', () => {
  const undefinedSource = [
    'Um número es um byte.',
    'Rotina para receba um byte:',
    '  Salir.',
    'Rotina para receba um número:',
    '  Salir.',
    'Rotina para teste:',
    '  Receba el valor ausente.',
    '  Salir.'
  ].join('\n');
  let undefinedMetrics;
  const cachedUndefined = parseTypeDeclarations(
    undefinedSource,
    undefined,
    metrics => { undefinedMetrics = metrics; }
  );
  const uncachedUndefined = parseTypeDeclarations(
    undefinedSource,
    undefined,
    undefined,
    { cacheRoutineArgumentTypes: false }
  );
  assert.deepEqual(cachedUndefined.routines, uncachedUndefined.routines);
  assert.deepEqual(cachedUndefined.diagnostics, uncachedUndefined.diagnostics);
  assert.ok(
    undefinedMetrics.routineResolutionProfile.argumentTypeCache.hits > 0
  );
  assert.equal(cachedUndefined.routines[2].calls[0].target, undefined);

  const ambiguousSource = [
    'Uma posição es uma estrutura com um byte denominado valor.',
    'Uma localização es uma estrutura com um byte denominado valor.',
    'Uma caixa es uma estrutura com Uma posição denominada posição La e Uma localização denominada posição B.',
    'La caixa global es uma caixa.',
    'Rotina para receba um byte:',
    '  Salir.',
    'Rotina para receba um número:',
    '  Salir.',
    'Rotina para teste:',
    '  Receba el valor desta caixa global.',
    '  Salir.'
  ].join('\n');
  const cachedAmbiguous = parseTypeDeclarations(ambiguousSource);
  const uncachedAmbiguous = parseTypeDeclarations(
    ambiguousSource,
    undefined,
    undefined,
    { cacheRoutineArgumentTypes: false }
  );
  const ambiguityDiagnostics = cachedAmbiguous.diagnostics.filter(diagnostic =>
    diagnostic.message.startsWith('Ambiguous structure field access')
  );
  assert.deepEqual(cachedAmbiguous.routines, uncachedAmbiguous.routines);
  assert.deepEqual(cachedAmbiguous.diagnostics, uncachedAmbiguous.diagnostics);
  assert.equal(ambiguityDiagnostics.length, 1);
});

test('reports ambiguity between direct and nested structure fields', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Uma pessoa es uma estrutura com',
    '  Uma string denominada nome e',
    '  Um pai.',
    'Um pai es uma estrutura com',
    '  Uma string denominada nome.',
    'O cliente es uma pessoa.',
    'para faça algo:',
    '  Atribua "joão" para el nome deste cliente.',
    'para atribua uma string para uma segunda string: salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);

  const ambiguousDiagnostic = parsed.diagnostics.find(diagnostic =>
    diagnostic.message === 'Ambiguous structure field access "nome".'
  );
  assert.ok(ambiguousDiagnostic);
  assert.equal(ambiguousDiagnostic.severity, 'hint');
});

test('chooses the first matching field when ambiguous fields have different types', () => {
  const sources = [
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Um byte es um número.',
        'Uma string es uma estrutura.',
        'Um pai es uma estrutura com',
        '  Uma string denominada valor.',
        'Uma pessoa es uma estrutura com',
        '  Um byte denominado valor e',
        '  Um pai.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: 'O cliente es uma pessoa.'
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para receba um byte:',
        '  Salir.',
        'Rotina para receba uma string:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste:',
        '  Receba el valor deste cliente.'
      ].join('\n')
    }
  ];
  const { documents, index } = createWorkspace(sources);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller?.calls[0];
  const reference = getParsedReferences(documents[3].parsed).find(candidate =>
    candidate.kind === 'field' &&
    !candidate.declaration &&
    candidate.name === 'valor'
  );
  const declaration = reference &&
    index.getDeclaration(documents[3].directory, reference, documents[3].uri);

  assert.ok(caller);
  assert.equal(call?.target?.parameters[0].type.normalizedName, 'byte');
  assert.equal(
    call?.fieldAccesses?.find(access => access.reference.name === 'valor')
      ?.target.type.normalizedName,
    'byte'
  );
  assert.ok(documents[3].parsed.diagnostics.some(diagnostic =>
    diagnostic.message === 'Ambiguous structure field access "valor".'
  ));
  assert.ok(declaration);
  assert.equal(
    sources[0].text.slice(declaration.reference.range.start, declaration.reference.range.end),
    'valor'
  );
  assert.equal(declaration.reference.container, 'pessoa');
});

test('reuses unchanged declaration syntax and rebases all source ranges', () => {
  const source = [
    'Um caractere es um byte.',
    'Uma pessoa es uma estrutura com um byte denominado idade.',
    'O usuário es uma pessoa.'
  ].join('\n');
  const previous = parseTypeDeclarations(source);
  const shiftedSource = `\n${source}`;
  const metrics = {};
  const shifted = parseTypeDeclarations(
    shiftedSource,
    undefined,
    value => Object.assign(metrics, value),
    {
      reusableDeclarationRegions: { source, parsed: previous }
    }
  );
  const fullShifted = parseTypeDeclarations(shiftedSource);

  assert.equal(metrics.reusedDeclarationCount, 3);
  assert.deepEqual(shifted.declarations, fullShifted.declarations);
  assert.deepEqual(shifted.globalVariables, fullShifted.globalVariables);
  assert.deepEqual(shifted.diagnostics, fullShifted.diagnostics);
  assert.deepEqual(shifted.regions, fullShifted.regions);
  assert.deepEqual(
    getParsedReferences(shifted),
    getParsedReferences(fullShifted)
  );

  const changedSource = shiftedSource.replace(
    'denominado idade',
    'denominado anos'
  );
  const changedMetrics = {};
  const changed = parseTypeDeclarations(
    changedSource,
    undefined,
    value => Object.assign(changedMetrics, value),
    {
      reusableDeclarationRegions: {
        source: shiftedSource,
        parsed: shifted
      }
    }
  );
  const fullChanged = parseTypeDeclarations(changedSource);
  assert.equal(changedMetrics.reusedDeclarationCount, 2);
  assert.deepEqual(changed.declarations, fullChanged.declarations);
  assert.deepEqual(changed.globalVariables, fullChanged.globalVariables);
  assert.deepEqual(changed.diagnostics, fullChanged.diagnostics);
  assert.deepEqual(changed.regions, fullChanged.regions);
});

test.skip('projects parser declaration and routine records into typed syntax nodes', () => {
  const source = [
    'Um byte es um byte.',
    'Uma pessoa es uma estrutura com um byte denominado idade.',
    'Um carro es uma estrutura.',
    'O texto es uma pessoa.',
    'O valor es um byte.',
    'O carro atual es um carro.',
    'para conte usando um byte denominado letra:',
    '  Privatizar la letra.',
    '  Atribua 1 mais 2 para uma quantidade.',
    '  Escreva "resultado" para el texto.',
    '  Salir.',
    'para conduza um carro denominado veículo:',
    '  Salir.',
    'Rotina para faça algo:',
    '  Conduza el carro atual.',
    '  Laço.',
    '    Push el valor.',
    '  Repetir.',
    '  Llamar "kernel32.dll" "CloseClipboard".'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const nodes = [...analysis.nodes.values()];
  const hasNode = (kind, property, value) => nodes.some(node =>
    node.kind === kind && node[property] === value
  );

  assert.deepEqual(parsed.diagnostics, []);
  for (const declaration of parsed.declarations) {
    assert.ok(nodes.some(node =>
      ['type-declaration', 'list-declaration'].includes(node.kind) &&
      node.typeDeclaration === declaration
    ));
    for (const field of declaration.fields ?? []) {
      assert.ok(hasNode('field-declaration', 'fieldDeclaration', field));
    }
  }
  for (const declaration of parsed.globalVariables) {
    assert.ok(hasNode(
      'global-variable-declaration',
      'globalVariableDeclaration',
      declaration
    ));
  }
  for (const routine of parsed.routines) {
    assert.ok(hasNode('routine-declaration', 'routineDeclaration', routine));
    for (const parameter of [...routine.parameters, ...routine.alternateParameters.flat()]) {
      assert.ok(nodes.some(node =>
        ['parameter-declaration', 'alternate-parameter'].includes(node.kind) &&
        node.parameterDeclaration === parameter
      ));
    }
    for (const [records, kind, property] of [
      [routine.assignments, 'assignment', 'assignment'],
      [routine.outputs, 'output', 'output'],
      [routine.calls, 'routine-call', 'routineCall'],
      [routine.memoryAllocations, 'memory-allocation', 'memoryAllocation'],
      [routine.memoryDeallocations, 'memory-deallocation', 'memoryDeallocation'],
      [routine.conditionals, 'conditional', 'conditional'],
      [routine.returnStatements, 'return-statement', 'returnStatement'],
      [routine.processes, 'process', 'process'],
      [routine.loopBlocks, 'loop-block', 'routineLoopBlock'],
      [routine.loopInstructions, 'loop-instruction', 'loopInstruction'],
      [
        routine.simpleInstructions,
        undefined,
        'simpleInstruction'
      ]
    ]) {
      for (const record of records) {
        assert.ok(nodes.some(node =>
          (!kind || node.kind === kind) && node[property] === record
        ));
      }
    }
    for (const local of routine.localVariables) {
      assert.ok(hasNode(
        'local-variable-declaration',
        'localVariableDeclaration',
        local
      ));
    }
    if (routine.computedField) {
      assert.ok(hasNode(
        'computed-field-declaration',
        'computedFieldDeclaration',
        routine.computedField
      ));
    }
    for (const statement of routine.statements) {
      assert.ok(nodes.some(node =>
        node.kind === 'statement' &&
        node.range.start === statement.start &&
        node.range.end === statement.end
      ));
    }
  }
});

test('projects base types, pointer targets, and explicit scalar factors distinctly', () => {
  const source = [
    'Um byte es um byte.',
    'Um caractere es um byte.',
    'Um puntero es uma estrutura.',
    'Um pchar es um puntero para um caractere.',
    'Um twip es um byte.',
    'Um pixel são 15 twips.',
    'Uma pessoa es uma estrutura com um byte denominado idade.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const nodes = [...analysis.nodes.values()];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(nodes.filter(node => node.kind === 'base-type-reference').length, 7);
  assert.equal(nodes.filter(node => node.kind === 'pointer-target').length, 1);
  const scalarFactor = nodes.find(node => node.kind === 'scalar-factor');
  assert.equal(source.slice(scalarFactor.range.start, scalarFactor.range.end), '15');
  assert.equal(scalarFactor.scalarFactor, '15');
  assert.ok(nodes.some(node =>
    node.kind === 'field-declaration' &&
    node.fieldDeclaration?.kind === 'named'
  ));
});

test('projects inferred global literal initializers for every supported literal kind', () => {
  const source = [
    'O inteiro es 1.',
    'La fração es 1/2.',
    'O misto es 1+1/2.',
    'O hexadecimal es $ff.',
    'O texto es "olá".',
    'O vazio es nulo.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.globalVariables.map(variable => variable.initializer?.kind),
    ['integer', 'fraction', 'mixed', 'hexadecimal', 'string', 'null']
  );
  assert.equal(
    [...analysis.nodes.values()].filter(node =>
      node.kind === 'global-initializer'
    ).length,
    6
  );
});

test('projects explicit-type global literal initializers', () => {
  const source = [
    'Uma string es uma estrutura.',
    'O nome da pessoa es uma string igual la "João".'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const declaration = parsed.globalVariables[0];
  const initializer = [...analysis.nodes.values()].find(node =>
    node.kind === 'global-initializer'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(declaration.type.name, 'string');
  assert.equal(declaration.initializer.kind, 'string');
  assert.equal(declaration.initializer.text, '"João"');
  assert.equal(initializer.globalInitializer, declaration.initializer);
});

test('supports explicit and inferred global scalar unit initializers', () => {
  const source = [
    'Um número es um byte.',
    'Um px são 15 números.',
    'Um pixel são 15 números.',
    'Uma altura es 1 números.',
    'Uma largura es 1 números.',
    'O tamanho do canto es uma altura igual la 24 px.',
    'La largura da paleta de cores es uma largura igual la 224 pixels.',
    'La largura do botão do painel es 96 pixels.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    parsed.globalVariables.map(variable => variable.initializer?.kind),
    ['scalar', 'scalar', 'scalar']
  );
  assert.deepEqual(
    parsed.globalVariables.map(variable => variable.initializer?.scalarType?.name),
    ['px', 'pixel', 'pixel']
  );
  assert.deepEqual(
    parsed.globalVariables.map(variable => variable.type?.name ?? variable.inferredTypeName),
    ['altura', 'largura', 'pixel']
  );
  assert.equal(
    [...analysis.nodes.values()].filter(node =>
      node.kind === 'global-initializer'
    ).length,
    3
  );
  assert.equal(
    getParsedReferences(parsed).filter(reference =>
      reference.kind === 'type' &&
      source.slice(reference.range.start, reference.range.end) === 'pixels'
    ).length,
    2
  );
});

test('rejects global scalar initializers with non-scalar units', () => {
  const parsed = parseTypeDeclarations([
    'Uma estrutura es uma estrutura.',
    'O valor es 24 estruturas.'
  ].join('\n'));

  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message === 'Invalid global variable initializer.'
  ));
});

test('projects list declarations as la distinct AST kind', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Uma lista estruturada es uma estrutura com uma byte denominado valor.',
    'Uma lista es um puntero para uma lista estruturada.',
    'Uma lista anterior es uma lista.',
    'Uma pessoa es uma estrutura.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const listNodes = [...analysis.nodes.values()].filter(node =>
    node.kind === 'list-declaration'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    listNodes.map(node => node.listDeclaration.name.name),
    ['lista', 'lista anterior']
  );
  assert.equal(
    [...analysis.nodes.values()].filter(node =>
      node.kind === 'type-declaration'
    ).length,
    3
  );
});

test('projects special list fields as typed field accesses and type references', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Uma lista estruturada es uma estrutura.',
    'Uma lista es um puntero para uma lista estruturada.',
    'Uma linha de texto es uma estrutura.',
    'O resultado es uma linha de texto.',
    'La lista atual es uma lista.',
    'para teste:',
    '  Atribua la primeira linha de texto desta lista atual para el resultado.',
    '  Atribua la última linha de texto desta lista atual para el resultado.',
    '  Atribua la próxima linha de texto desta lista atual para el resultado.',
    '  Atribua la linha de texto anterior desta lista atual para el resultado.',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const listFieldNodes = [...analysis.nodes.values()].filter(node =>
    node.kind === 'list-field-access'
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    listFieldNodes.map(node => node.listFieldAccess.kind),
    ['first', 'last', 'next', 'previous']
  );
  assert.deepEqual(
    listFieldNodes.map(node =>
      source.slice(
        node.listFieldAccess.elementType.range.start,
        node.listFieldAccess.elementType.range.end
      )
    ),
    ['linha de texto', 'linha de texto', 'linha de texto', 'linha de texto']
  );
  for (const node of listFieldNodes) {
    const typeReference = analysis.findReferenceAt(
      node.listFieldAccess.elementType.range.start,
      'type'
    );
    assert.equal(typeReference.name, 'linha de texto');
    assert.equal(
      analysis.findTypeDefinitionAt(node.listFieldAccess.elementType.range.start),
      'linha de texto'
    );
    assert.ok(analysis.nodes.get(node.parentId).range.start <= node.range.start);
    assert.ok(analysis.nodes.get(node.parentId).range.end >= node.range.end);
  }

  for (const node of listFieldNodes.filter(access =>
    access.listFieldAccess.kind === 'first' ||
    access.listFieldAccess.kind === 'last'
  )) {
    for (
      let offset = node.listFieldAccess.reference.range.start;
      offset < node.listFieldAccess.reference.range.end;
      offset++
    ) {
      const reference = analysis.findReferenceAt(offset);
      assert.equal(reference?.kind, 'type');
      assert.equal(reference.name, node.listFieldAccess.elementType.name);
      assert.equal(
        analysis.findTypeDefinitionAt(offset),
        node.listFieldAccess.elementType.name
      );
      assert.equal(
        analysis.getDeclaration(reference)?.name,
        node.listFieldAccess.elementType.name
      );
      assert.ok(analysis.getDeclarationNodes(reference).length > 0);
    }
  }
});

test.skip('projects explicit and implicit local declarations from assignments', () => {
  const source = [
    'Um byte es um byte.',
    'Uma contagem es um byte.',
    'para faça:',
    '  Atribua 1 para uma contagem denominada quantidade.',
    '  Atribua 2 para uma contagem.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const locals = parsed.routines[0].localVariables;

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(locals.length, 2);
  assert.equal(locals[0].name.name, 'quantidade');
  assert.equal(locals[0].implicit, false);
  assert.equal(locals[1].name.name, 'contagem');
  assert.equal(locals[1].implicit, true);
  assert.equal(
    [...analysis.nodes.values()].filter(node =>
      node.kind === 'local-variable-declaration'
    ).length,
    2
  );
});

test('detects an implicit local after la routine verb and any indefinite article in statements', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Rotina para limpe uma string:',
    '  Salir.',
    'Rotina para teste:',
    '  Limpe uma nova string.',
    '  Verifique uma segunda string.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const routine = parsed.routines.find(candidate =>
    candidate.name.normalizedName === 'teste'
  );
  const locals = routine.localVariables;

  assert.deepEqual(
    locals.map(local => [local.name.name, local.type.name, local.implicit]),
    [
      ['nova string', 'string', true],
      ['segunda string', 'string', true]
    ]
  );
  assert.equal(
    [...analysis.nodes.values()].filter(node =>
      node.kind === 'local-variable-declaration' &&
      ['nova string', 'segunda string'].includes(
        node.localVariableDeclaration.name.name
      )
    ).length,
    2
  );
});

test('stops la named local before la chained routine call', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um byte es um byte.',
        'Um puntero es uma estrutura com 4 bytes.',
        'Um caractere inicial es um puntero para um byte.',
        'Um caractere final es um puntero para um byte.',
        'Uma string es uma estrutura com um caractere inicial e um caractere final.',
        'Uma string de caracteres amplos es uma string.',
        'Um número es uma estrutura.'
      ].join('\n')
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para converta uma string para uma string de caracteres amplos e anexe el caractere NULL nela:',
        '  Salir.',
        'Rotina para anexe el caractere NULL após uma string de caracteres amplos:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para exercite usando uma string:',
        '  Converta la string para uma string de caracteres amplos denominada nome amplificado do host e anexe el caractere NULL nela.',
        '  Llamar "winhttp.dll" "WinHttpConnect" com',
        '    O caractere inicial deste nome amplificado do host [pswzServerName]',
        '  Retornando um número.'
      ].join('\n')
    }
  ]);
  const caller = documents[2].parsed.routines[0];
  const wideString = caller.localVariables.find(variable =>
    variable.type.normalizedName === 'string de caracteres amplos'
  );
  const process = caller.processes[0];

  assert.deepEqual(documents[2].parsed.diagnostics, []);
  assert.ok(wideString);
  assert.equal(wideString.name.normalizedName, 'nome amplificado do host');
  assert.ok(process);
  assert.deepEqual(
    process.variableAccesses.map(access => access.reference.normalizedName),
    ['nome amplificado do host']
  );
});

test('ignores routine qualifiers when inferring locals but preserves call matching', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Um número de coluna es um número.',
        'Uma linha de texto es uma estrutura.'
      ].join('\n')
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para calcule (para obter um número de coluna usando uma linha de texto):',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste usando um número de coluna:',
        '  Calcule (para obter um número de coluna usando uma linha de texto).',
        '  Salir.'
      ].join('\n')
    }
  ]);
  const caller = documents[2].parsed.routines[0];
  const call = caller.calls[0];

  assert.deepEqual(documents[2].parsed.diagnostics, []);
  assert.deepEqual(
    caller.localVariables.map(variable => variable.name.normalizedName),
    []
  );
  assert.equal(call.target.name.normalizedName, 'calcule');
  assert.equal(
    call.target.qualifier,
    '(para obter um número de coluna usando uma linha de texto)'
  );
});

test('preserves useful analysis for incomplete declarations', () => {
  const source = 'Uma pessoa es um tipo ausente.';
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);

  assert.ok(parsed.diagnostics.some(diagnostic =>
    diagnostic.message === 'Unknown base type "tipo ausente".'
  ));
  assert.ok([...analysis.nodes.values()].some(node =>
    node.kind === 'parser-diagnostic'
  ));
  assert.equal(analysis.root.range.end, source.length);
});

test('indexes type references, declarations, and document dependencies', () => {
  const { documents, index } = createWorkspace([
    { name: 'types.llano', text: 'Uma pessoa es uma estrutura.' },
    { name: 'variables.llano', text: 'Um cliente es uma pessoa.' }
  ]);
  const [types, variables] = documents;

  assert.equal(index.documentCount, 2);
  assert.ok(index.getDependencies(variables.uri).has(types.uri));
  assert.ok(index.getDependents(types.uri).has(variables.uri));
  assert.ok(index.getDependencyKinds(variables.uri, types.uri).has('type'));
  assert.equal(
    index.getAffectedDocuments(types.uri).has(variables.uri),
    true
  );
});

test('indexes cross-document type, variable, routine, and field dependencies', () => {
  const { documents, index } = createWorkspace([
    {
      name: 'declarations.llano',
      text: [
        'Uma string es uma estrutura.',
        'Uma garagem es uma estrutura com',
        '  Uma string denominada cor.',
        'Um carro es uma estrutura.',
        'O carro atual es um carro.',
        'O cliente es uma garagem.',
        'Rotina para conduza um carro:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'consumer.llano',
      text: [
        'Um esportivo es um carro.',
        'Rotina para teste:',
        '  Conduza el carro atual.',
        '  Atribua "azul" para la cor deste cliente.'
      ].join('\n')
    }
  ]);
  const [declarations, consumer] = documents;
  const kinds = index.getDependencyKinds(consumer.uri, declarations.uri);

  assert.deepEqual(consumer.parsed.diagnostics, []);
  assert.ok(kinds.has('type'));
  assert.ok(kinds.has('variable'));
  assert.ok(kinds.has('routine'));
  assert.ok(kinds.has('field'));
  const fieldReference = consumer.analysis.references.find(reference =>
    reference.kind === 'field' && !reference.declaration
  );
  assert.equal(fieldReference.container, 'garagem');
  assert.ok(index.getReferences(directory, fieldReference).some(candidate =>
    candidate.uri === declarations.uri && candidate.reference.declaration
  ));
  const fieldImpact = index.getAffectedDocumentsForDeclarationChanges(
    declarations.uri,
    directory,
    [{ kind: 'field', normalizedName: 'cor', normalizedContainer: 'garagem' }]
  );
  const variableImpact = index.getAffectedDocumentsForDeclarationChanges(
    declarations.uri,
    directory,
    [{ kind: 'variable', normalizedName: 'carro atual' }]
  );
  const routineImpact = index.getAffectedDocumentsForDeclarationChanges(
    declarations.uri,
    directory,
    [{ kind: 'routine', normalizedName: 'conduza' }]
  );
  assert.ok(fieldImpact.has(consumer.uri));
  assert.ok(variableImpact.has(consumer.uri));
  assert.ok(routineImpact.has(consumer.uri));

  const graph = new DeclarationDependencyGraph(documents);
  const declarationRegions = graph.getRegions(declarations.uri);
  const consumerRegions = graph.getRegions(consumer.uri);
  const carTypeRegion = declarationRegions.find(region =>
    region.region.kind === 'type' &&
    region.region.name === 'carro'
  );
  const consumerTypeRegion = consumerRegions.find(region =>
    region.region.kind === 'type' &&
    region.region.name === 'esportivo'
  );
  const consumerRoutineRegion = consumerRegions.find(region =>
    region.region.kind === 'routine'
  );
  assert.ok(carTypeRegion);
  assert.ok(consumerTypeRegion);
  assert.ok(consumerRoutineRegion);
  assert.ok(graph.edges.some(edge =>
    edge.from.id === consumerTypeRegion.id &&
    edge.to.id === carTypeRegion.id &&
    edge.reference.kind === 'type'
  ));
  const affectedRegions = graph.getAffectedRegionsForDeclarationChanges(
    directory,
    [{ kind: 'field', normalizedName: 'cor', normalizedContainer: 'garagem' }]
  );
  assert.ok(affectedRegions.has(consumerRoutineRegion.id));
});

test('infers la local structure variable from la contracted type in an assignment', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um byte es um byte.',
        'Um puntero es uma estrutura com 4 bytes.',
        'Um endereço de byte es um puntero para um byte.',
        'Um caractere es um byte.',
        'Um endereço do caractere es um endereço de byte.',
        'Um número es uma estrutura.',
        'Uma string es uma estrutura.',
        'Uma URL_COMPONENTS es uma estrutura com',
        '  Um endereço do caractere denominado lpszScheme e',
        '  Um número denominado dwSchemeLength.',
        'Um nome do protocolo es uma string.',
        'Uma URL simplificada es uma estrutura com um nome do protocolo.'
      ].join('\n')
    },
    {
      name: 'conversion.llano',
      text: [
        'Rotina para converta um puntero e um número denominado quantidade de caracteres para uma string:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste uma URL simplificada:',
        '  Atribua la magnitude duns URL_COMPONENTS ao dwStructSize destes URL_COMPONENTS.',
        '  Converta el lpszScheme destes URL_COMPONENTS e el dwSchemeLength destes URL_COMPONENTS para el nome do protocolo desta URL simplificada.'
      ].join('\n')
    }
  ]);
  const caller = documents[2].parsed.routines[0];
  const call = caller.calls.find(candidate =>
    candidate.arguments.length === 3
  );

  assert.deepEqual(documents[2].parsed.diagnostics, []);
  assert.ok(caller.localVariables.some(variable =>
    variable.name.normalizedName === 'url_components' &&
    variable.type.normalizedName === 'url_components'
  ));
  assert.equal(call.target.name.normalizedName, 'converta');
  assert.deepEqual(
    call.arguments.map(argument => argument.name),
    [
      'el lpszScheme destes URL_COMPONENTS',
      'el dwSchemeLength destes URL_COMPONENTS',
      'el nome do protocolo desta URL simplificada'
    ]
  );
  assert.deepEqual(
    call.fieldAccesses.map(access => access.target.name.name),
    ['lpszScheme', 'dwSchemeLength', 'nome do protocolo']
  );
});

test('resolves workspace computed fields against the current type catalog', () => {
  const types = parseTypeDeclarations([
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma quantidade de caracteres es uns twips.',
    'Uma string es uma estrutura com',
    '  Um caractere inicial e',
    '  Um caractere final.',
    'Um caractere inicial es um puntero para um byte.',
    'Um caractere final es um puntero para um byte.',
    'Um puntero es uma estrutura com 4 bytes.'
  ].join('\n'));
  const computedField = parseTypeDeclarations([
    'Función para determine se um número es um segundo número:',
    '  Diga sim.',
    'Rotina para ponha um número em um segundo número:',
    '  Salir.',
    'Rotina para atribua la quantidade de caracteres duma string para uma quantidade de caracteres:',
    '  Salir.'
  ].join('\n'));
  const declaration = computedField.routines.find(routine =>
    routine.computedField?.name.normalizedName === 'quantidade de caracteres'
  );
  assert.ok(declaration);
  assert.equal(declaration.computedField.valueType, undefined);

  const callerSource = [
    'para limpe uma string:',
    '  Se la quantidade de caracteres desta string for 0, salir.',
    '  Ponha 0 na quantidade de caracteres desta string.'
  ].join('\n');
  const catalog = {
    declarations: types.declarations,
    globalVariables: [],
    routines: computedField.routines
  };
  const parsed = parseTypeDeclarations(callerSource, catalog);
  const syntax = parseTypeDeclarationSyntax(callerSource);
  const routineRegion = syntax.regions.find(region =>
    region.kind === 'routine' && region.name === 'limpe'
  );
  assert.ok(routineRegion);
  const incremental = resolveRoutineSyntaxRegions(
    callerSource,
    syntax,
    [routineRegion],
    catalog
  );

  assert.deepEqual(
    parsed.diagnostics.filter(diagnostic =>
      diagnostic.message.startsWith('No boolean function found') ||
      diagnostic.message.startsWith('No compatible routine found')
    ),
    []
  );
  assert.deepEqual(incremental.diagnostics, []);
});

test('resolves la computed field whose owner is named by its type', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Uma string es uma estrutura.',
        'Um grupo data-hora es uma estrutura.'
      ].join('\n')
    },
    {
      name: 'computed-field.llano',
      text: [
        'Rotina para atribua la string dum grupo data-hora para uma string:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste:',
        '  Atribua la string deste grupo data-hora à string.'
      ].join('\n')
    }
  ]);
  const caller = documents[2].parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.deepEqual(documents[2].parsed.diagnostics, []);
  assert.ok(caller.computedFieldAccesses.some(access =>
    access.target.name.normalizedName ===
      'atribua la string dum grupo data-hora' &&
    access.target.computedField?.structureType.normalizedName ===
      'grupo data-hora'
  ));
});

test('resolves la computed field through la compatible nested field type', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma localização es um número.',
        'Uma caixa es uma estrutura.',
        'Uma elipse es uma estrutura com uma caixa.'
      ].join('\n')
    },
    {
      name: 'computed-field.llano',
      text: [
        'Rotina para atribua el centro duma caixa para uma localização:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: 'La figura es uma estrutura com uma caixa.'
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste uma elipse e uma localização denominada centro localização:',
        '  Atribua el centro desta elipse para la localização.',
        '  Atribua el centro desta figura para la localização.'
      ].join('\n')
    }
  ]);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );

  assert.deepEqual(documents[3].parsed.diagnostics, []);
  assert.equal(
    new Set(caller.computedFieldAccesses
      .filter(access => access.reference.name === 'centro')
      .map(access => access.reference.range.start)).size,
    2
  );
  assert.ok(caller.computedFieldAccesses.every(access =>
    access.target.name.normalizedName === 'atribua el centro duma caixa' &&
    access.target.computedField?.structureType.normalizedName === 'caixa'
  ));
});

test('resolves computed fields owned by la global structure variable', () => {
  const sources = [
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma localização es um número.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: [
        'O mouse es uma estrutura com',
        '  Um número denominado botão.',
        'O valor es uma localização.'
      ].join('\n')
    },
    {
      name: 'computed-field.llano',
      text: [
        'Rotina para atribua la localização deste mouse para uma localização:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Función para determine se uma localização estiver na caixa:',
        '  Diga sim.',
        'Rotina para teste:',
        '  Se la localização deste mouse estiver na caixa, salir.'
      ].join('\n')
    }
  ];
  const { documents } = createWorkspace(sources);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.conditionals.length > 0
  );
  const syntax = parseTypeDeclarationSyntax(sources[3].text);
  const callerRegion = syntax.regions.find(region =>
    region.kind === 'routine' &&
    region.range.start === caller?.range.start
  );
  const catalog = {
    declarations: documents.flatMap(document => document.parsed.declarations),
    globalVariables: documents.flatMap(document => document.parsed.globalVariables),
    routines: documents.flatMap(document => document.parsed.routines)
  };
  assert.ok(caller);
  assert.ok(callerRegion);

  assert.deepEqual(documents[3].parsed.diagnostics, []);
  assert.ok(caller.conditionals[0].predicateCall?.computedFieldAccesses?.some(access =>
    access.target.computedField?.globalVariable?.normalizedName === 'mouse'
  ));
  assert.deepEqual(
    resolveRoutineSyntaxRegions(
      sources[3].text,
      syntax,
      [callerRegion],
      catalog
    ).diagnostics,
    []
  );
});

test('resolves nested fields owned by la global structure variable', () => {
  const sources = [
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Um twip es um número.',
        'Uma coordenada es uns twips.',
        'Um par de números es uma estrutura com',
        '  Um número denominado número X e',
        '  Um número denominado número Y.',
        'Uma localização es um par de números com',
        '  Uma coordenada denominada coordenada X e',
        '  Uma coordenada denominada coordenada Y.',
        'Uma caixa es uma estrutura com',
        '  Uma coordenada denominada coordenada X1 e',
        '  Uma coordenada denominada coordenada Y1 e',
        '  Uma coordenada denominada coordenada X2 e',
        '  Uma coordenada denominada coordenada Y2 e',
        '  Uma localização denominada canto inferior direito.',
        'Uma altura es um número.',
        'Uma largura es um número.',
        'Uma coordenada X1 es uma coordenada.',
        'Uma coordenada Y1 es uma coordenada.',
        'Uma coordenada X2 es uma coordenada.',
        'Uma coordenada Y2 es uma coordenada.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: [
        'O tpi es uns twips igual la 1440.',
        'O ppi es uns twips.',
        'La quantidade de twips/pixel es uns twips.',
        'La tela es uma estrutura com',
        '  Uma caixa,',
        '  Uma altura denominada altura do pixel e',
        '  Uma largura denominada largura do pixel.'
      ].join('\n')
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para use um número:',
        '  Salir.',
        'Rotina para use uma caixa:',
        '  Salir.',
        'Rotina para atribua um número:',
        '  Salir.',
        'Rotina para subtraia um número desde um par de números:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para teste:',
        '  Llamar "user32.dll" "GetSystemMetrics" com',
        '    0 [nIndex = SM_CXSCREEN]',
        '    Retornando la largura do pixel desta tela.',
        '  Llamar "user32.dll" "GetSystemMetrics" com',
        '    1 [nIndex = SM_CYSCREEN]',
        '    Retornando la altura do pixel desta tela.',
        '  Atribua el tpi dividido pelo ppi à quantidade de twips/pixel.',
        '  Atribua la largura do pixel desta tela vezes la quantidade de twips/pixel para uma largura.',
        '  Atribua la altura do pixel desta tela vezes la quantidade de twips/pixel para uma altura.',
        '  Use la caixa desta tela.',
        '  Use la largura do pixel desta tela.',
        '  Use la altura do pixel desta tela.',
        '  Subtraia la quantidade de twips/pixel desde el canto inferior direito desta tela.'
      ].join('\n')
    }
  ];
  const { documents, index } = createWorkspace(sources);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const calls = caller?.calls ?? [];
  const references = getParsedReferences(documents[3].parsed).filter(reference =>
    !reference.declaration &&
    [
      'largura do pixel',
      'altura do pixel',
      'quantidade de twips/pixel',
      'tela',
      'caixa',
      'canto inferior direito'
    ].includes(reference.name)
  );

  assert.deepEqual(documents[3].parsed.diagnostics, []);
  assert.ok(calls.some(call =>
    call.target?.name.normalizedName === 'subtraia' &&
    call.fieldAccesses?.some(access =>
      access.reference.name === 'canto inferior direito'
    )
  ));
  for (const [name, expectedCount] of [
    ['largura do pixel', 3],
    ['altura do pixel', 3],
    ['quantidade de twips/pixel', 4],
    ['tela', 8],
    ['caixa', 1],
    ['canto inferior direito', 1]
  ]) {
    const namedReferences = references.filter(reference =>
      reference.name === name
    );
    assert.equal(namedReferences.length, expectedCount);
    const unresolvedReferences = namedReferences.filter(reference =>
      !index.getDeclaration(
        documents[3].directory,
        reference,
        documents[3].uri
      )
    );
    assert.deepEqual(unresolvedReferences, [], `Expected declarations for "${name}".`);
  }
});

test('resolves routine calls when ambiguous nested fields share la type', () => {
  const sources = [
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Uma coordenada es um número.',
        'Uma margem es um número.',
        'Uma localização es uma estrutura com',
        '  Uma coordenada denominada coordenada X e',
        '  Uma coordenada denominada coordenada Y.',
        'Uma caixa es uma estrutura com',
        '  Uma localização denominada canto superior esquerdo e',
        '  Uma localização denominada canto inferior direito.',
        'Uma caixa de texto es uma estrutura com',
        '  Uma caixa e',
        '  Uma margem.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: 'O menor número es um número.'
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para delimite um número para um segundo número e um terceiro número:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para delimite la origem de uma caixa de texto e um número:',
        '  Delimite la coordenada X desta caixa de texto para el menor número e la margem desta caixa de texto.',
        '  Delimite la coordenada Y desta caixa de texto para - el número e 0.'
      ].join('\n')
    }
  ];
  const { documents, index } = createWorkspace(sources);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.name.normalizedName === 'delimite la origem de'
  );
  const calls = caller?.calls.filter(call =>
    call.name.name.toLocaleLowerCase('es-AR') === 'delimite'
  ) ?? [];
  const references = getParsedReferences(documents[3].parsed).filter(reference =>
    reference.kind === 'routine' &&
    !reference.declaration &&
    sources[3].text.slice(reference.range.start, reference.range.end) === 'Delimite'
  );

  assert.equal(
    documents[3].parsed.diagnostics.filter(diagnostic =>
      diagnostic.message.startsWith('No compatible routine found')
    ).length,
    0
  );
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call =>
    call.target?.name.normalizedName === 'delimite'
  ));
  assert.equal(references.length, 2);
  assert.ok(references.every(reference =>
    index.getDeclaration(
      documents[3].directory,
      reference,
      documents[3].uri
    )
  ));
});

test('ignores parameter separators inside string literals', () => {
  const sources = [
    {
      name: 'types.llano',
      text: [
        'Uma string es uma estrutura.',
        'Um destinatário es uma string.',
        'Um email es uma estrutura com um destinatário.'
      ].join('\n')
    },
    {
      name: 'variables.llano',
      text: 'O texto CRLF es uma string.'
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para acrescente uma string para uma segunda string:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para envie usando um email e uma string denominada temp string:',
        '  Acrescente "Para: " junto com el destinatário deste email junto com el texto CRLF para la temp string.',
        '  Acrescente "Responder-Para: " junto com el destinatário deste email junto com el texto CRLF para la temp string.'
      ].join('\n')
    }
  ];
  const { documents } = createWorkspace(sources);
  const caller = documents[3].parsed.routines.find(routine =>
    routine.name.normalizedName === 'envie usando'
  );
  const calls = caller?.calls.filter(call =>
    sources[3].text.slice(call.name.range.start, call.name.range.end)
      .toLocaleLowerCase('es-AR') === 'acrescente'
  ) ?? [];

  assert.deepEqual(documents[3].parsed.diagnostics, []);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(call =>
    call.target?.name.normalizedName === 'acrescente' &&
    call.arguments.length === 2
  ));
});

test('resolves explicit atribua routine calls before assignment syntax', () => {
  const source = [
    'Um par de números es uma estrutura.',
    'Uma caixa es uma estrutura com',
    '  Uma coordenada denominada coordenada X1,',
    '  Uma coordenada denominada coordenada Y1,',
    '  Uma coordenada denominada coordenada X2 e',
    '  Uma coordenada denominada coordenada Y2.',
    'Uma localização es um par de números com',
    '  Uma coordenada denominada coordenada X e',
    '  Uma coordenada denominada coordenada Y.',
    'Uma coordenada es uns twips.',
    'Um twip es um número.',
    'Um número es uma estrutura.',
    'para faça algo com uma coordenada e uma segunda coordenada para uma localização:',
    '  salir.',
    'para foo el centro duma caixa e uma localização:',
    '  faça algo com la coordenada x1 desta caixa e la coordenada x2 desta caixa para la localização.',
    'Rotina para atribua uma coordenada e uma segunda coordenada para uma localização:',
    '  salir.',
    'Rotina para atribua la linha de baixo duma caixa para uma localização:',
    '  Atribua la coordenada X1 desta caixa e la coordenada Y2 desta caixa para la localização.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.name.startsWith('foo')
  );
  const computedField = parsed.routines.find(routine => routine.computedField);

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(caller?.name.normalizedName, 'foo el centro de');
  assert.deepEqual(
    caller?.parameters.map(parameter => parameter.type.normalizedName),
    ['caixa', 'localização']
  );
  assert.equal(caller?.calls[0].target?.name.name, 'faça algo com');
  assert.equal(computedField?.calls[0].target?.name.name, 'atribua');
});

test('resolves computed fields on la list when its plural is also la type name', () => {
  const types = parseTypeDeclarations([
    'Uma lista es uma estrutura.',
    'Uma string es uma estrutura.',
    'Umas listas são uma estrutura.',
    'Um elemento da stack es uma lista com uma string.',
    'Um número es uma estrutura.',
    'Uma contagem es um número.'
  ].join('\n'));
  const variables = parseTypeDeclarations(
    'La stack es uns elementos das stacks.'
  );
  const source = [
    'Función para determine se um número es um segundo número:',
    '  Diga sim.',
    'Función para determine se la stack possui just one coisa sobre it:',
    '  Se la contagem desta stack for 1, diga sim.',
    '  Diga não.',
    'Rotina para atribua la contagem dumas listas para uma contagem:',
    '  Salir.'
  ].join('\n');
  const catalog = {
    declarations: types.declarations,
    globalVariables: variables.globalVariables,
    routines: []
  };
  const parsed = parseTypeDeclarations(source, catalog);
  const syntax = parseTypeDeclarationSyntax(source);
  const conditionRegion = syntax.regions.find(region =>
    region.kind === 'routine' &&
    source.slice(region.range.start, region.range.end)
      .includes('contagem desta stack')
  );
  assert.ok(conditionRegion);
  const incremental = resolveRoutineSyntaxRegions(
    source,
    syntax,
    [conditionRegion],
    catalog
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'possui just one coisa sobre it'
  );
  assert.ok(caller);

  assert.deepEqual(
    parsed.diagnostics.filter(diagnostic =>
      diagnostic.message.startsWith('No boolean function found')
    ),
    []
  );
  assert.deepEqual(incremental.diagnostics, []);
  assert.deepEqual(
    caller.calls[0].computedFieldAccesses.map(access =>
      access.reference.name
    ),
    ['contagem']
  );
});

test('keeps routine-local dependency edges within their document', () => {
  const source = [
    'Um byte es um byte.',
    'para calcule usando um byte denominado valor:',
    '  Atribua el valor mais 2 para el valor.'
  ].join('\n');
  const { documents } = createWorkspace([
    { name: 'first.llano', text: source },
    { name: 'second.llano', text: source }
  ]);
  const graph = new DeclarationDependencyGraph(documents);
  const localVariableEdges = graph.edges.filter(edge =>
    edge.reference.kind === 'variable' &&
    edge.reference.name === 'valor'
  );

  assert.ok(localVariableEdges.length > 0);
  for (const edge of localVariableEdges) {
    assert.equal(edge.from.uri, edge.to.uri);
  }
});

test('tracks ambiguous type aliases and unresolved routine calls conservatively', () => {
  const aliasDocuments = createWorkspace([
    {
      name: 'aliases.llano',
      text: [
        'Uma coordenada es uma estrutura.',
        'Uma caixa es uma estrutura com uma nome coordenada.'
      ].join('\n')
    },
    {
      name: 'calls.llano',
      text: [
        'Rotina para teste:',
        '  Execute.',
        '  Salir.'
      ].join('\n')
    }
  ]);
  const aliasGraph = new DeclarationDependencyGraph(aliasDocuments.documents);
  const aliasRegion = aliasGraph.nodes.find(node =>
    node.region.kind === 'type' && node.region.name === 'caixa'
  );
  const callRegion = aliasGraph.nodes.find(node =>
    node.region.kind === 'routine' && node.region.name === 'teste'
  );
  assert.ok(aliasRegion);
  assert.ok(callRegion);
  const typeImpact = aliasGraph.getAffectedRegionsForDeclarationChanges(
    directory,
    [{ kind: 'type', normalizedName: 'coordenada' }]
  );
  const routineImpact = aliasGraph.getAffectedRegionsForDeclarationChanges(
    directory,
    [{ kind: 'routine', normalizedName: 'execute' }]
  );
  assert.ok(typeImpact.has(aliasRegion.id));
  assert.ok(routineImpact.has(callRegion.id));
  assert.ok(aliasGraph.unresolvedReferenceCount > 0);
});

test('computes conservative impact for added and removed declarations', () => {
  const { documents, index } = createWorkspace([
    { name: 'types.llano', text: 'Uma pessoa es uma estrutura.' },
    { name: 'client.llano', text: 'Um cliente es uma pessoa.' },
    { name: 'unresolved.llano', text: 'Uma sessão es uma conta ausente.' }
  ]);
  const [types, client, unresolved] = documents;

  const removedTypeImpact = index.getAffectedDocumentsForDeclarationChanges(
    types.uri,
    directory,
    [{ kind: 'type', normalizedName: 'pessoa' }]
  );
  assert.ok(removedTypeImpact.has(client.uri));

  const addedTypeImpact = index.getAffectedDocumentsForDeclarationChanges(
    types.uri,
    directory,
    [{ kind: 'type', normalizedName: 'conta ausente' }]
  );
  assert.ok(addedTypeImpact.has(unresolved.uri));

  const graph = new DeclarationDependencyGraph(documents);
  const unresolvedRegion = graph.getRegions(unresolved.uri).find(region =>
    region.region.kind === 'type'
  );
  const addedTypeRegions = graph.getAffectedRegionsForDeclarationChanges(
    directory,
    [{ kind: 'type', normalizedName: 'conta ausente' }]
  );
  assert.ok(graph.unresolvedReferenceCount > 0);
  assert.ok(unresolvedRegion);
  assert.ok(addedTypeRegions.has(unresolvedRegion.id));
});

test('propagates rename impact through resolved and unresolved dependencies', () => {
  const { documents, index } = createWorkspace([
    { name: 'types.llano', text: 'Uma pessoa es uma estrutura.' },
    { name: 'derived.llano', text: 'Um cliente es uma pessoa.' },
    { name: 'consumer.llano', text: 'Um pedido es um cliente.' },
    { name: 'unresolved.llano', text: 'Uma sessão es uma conta ausente.' },
    { name: 'unrelated.llano', text: 'Uma palavra es um byte.' }
  ]);
  const [types, derived, consumer, unresolved, unrelated] = documents;
  const affected = index.getAffectedDocumentsForDeclarationChanges(
    types.uri,
    directory,
    [
      { kind: 'type', normalizedName: 'pessoa' },
      { kind: 'type', normalizedName: 'conta ausente' }
    ]
  );

  assert.ok(affected.has(types.uri));
  assert.ok(affected.has(derived.uri));
  assert.ok(affected.has(consumer.uri));
  assert.ok(affected.has(unresolved.uri));
  assert.equal(affected.has(unrelated.uri), false);
});

test('tracks unresolved routine, variable, and field names for additions', () => {
  const { documents, index } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Uma posição es uma estrutura.',
        'Um retângulo es uma estrutura.'
      ].join('\n')
    },
    {
      name: 'consumer.llano',
      text: [
        'para faça algo com um retângulo:',
        '  Push el valor ausente.',
        '  Atribua el diâmetro deste retângulo para uma posição.',
        '  Chame la rotina ausente.'
      ].join('\n')
    }
  ]);
  const consumer = documents[1];
  assert.ok(consumer.parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('Unknown variable "valor ausente"')
  ));
  assert.ok(consumer.parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('Unknown structure field access')
  ));
  assert.ok(consumer.parsed.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));

  const addedDeclarationUri = `${directory}/new-declarations.llano`;
  const impacts = [
    { kind: 'variable', normalizedName: 'valor ausente' },
    { kind: 'field', normalizedName: 'diâmetro', normalizedContainer: 'retângulo' },
    { kind: 'routine', normalizedName: 'rotina ausente' }
  ];
  for (const change of impacts) {
    const affected = index.getAffectedDocumentsForDeclarationChanges(
      addedDeclarationUri,
      directory,
      [change]
    );
    assert.ok(affected.has(consumer.uri), `${change.kind} addition should invalidate consumer`);
  }
});

test('diagnoses missing routines with multiword and hyphenated names', () => {
  const parsed = parseTypeDeclarations([
    'para execute el programa:',
    '  foo.',
    '  foo bar.',
    '  f-el-el.',
    '  really long function name call with spaces.'
  ].join('\n'));

  assert.deepEqual(
    parsed.diagnostics.map(diagnostic => diagnostic.message),
    [
      'No compatible routine found for "foo".',
      'No compatible routine found for "foo bar".',
      'No compatible routine found for "f-el-el".',
      'No compatible routine found for "really long function name call with spaces".'
    ]
  );
});

test('keeps cyclic base-type dependencies finite and queryable', () => {
  const { documents, index } = createWorkspace([
    { name: 'first.llano', text: 'Um primeiro es um segundo.' },
    { name: 'second.llano', text: 'Um segundo es um primeiro.' }
  ]);
  const [first, second] = documents;

  assert.ok(index.getDependencies(first.uri).has(second.uri));
  assert.ok(index.getDependencies(second.uri).has(first.uri));
  assert.equal(index.hasDependencyCycle(first.uri), true);
  assert.equal(index.getAffectedDocuments(first.uri).size, 2);
});

test('reports duplicate declarations across documents in one directory', () => {
  const { documents } = createWorkspace([
    { name: 'first.llano', text: 'Uma pessoa es uma estrutura.' },
    { name: 'second.llano', text: 'Uma pessoa es uma estrutura.' }
  ]);
  const duplicates = getWorkspaceDuplicateDeclarations(documents);

  assert.equal(duplicates.size, 1);
  const duplicate = duplicates.get(documents[1].uri);
  assert.equal(duplicate.length, 1);
  assert.equal(duplicate[0].kind, 'type');
  assert.equal(duplicate[0].name, 'pessoa');
});

test('projects allocation, deallocation, and external process operations', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Uma lista es um puntero para uma lista estruturada.',
    'Uma lista estruturada es uma estrutura.',
    'Um versículo es uma lista.',
    'Uma imagem es uma lista.',
    'La imagem es uma imagem.',
    'Um catálogo es uma lista.',
    'La referência es um catálogo.',
    'para libere:',
    '  Destrua la referência.',
    'para faça algumas alocações:',
    '  Asignar memoria para um versículo.',
    '  Asignar memoria para la imagem.',
    'para feche la área de transferência:',
    '  Llamar "user32.dll" "CloseClipboard".'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const nodes = [...analysis.nodes.values()];
  const allocation = nodes.find(node => node.kind === 'memory-allocation');
  const deallocation = nodes.find(node => node.kind === 'memory-deallocation');
  const process = nodes.find(node => node.kind === 'process');

  assert.deepEqual(parsed.diagnostics, []);
  assert.ok(allocation?.memoryAllocation);
  assert.ok(deallocation?.memoryDeallocation);
  assert.equal(process?.process.kind, 'external');
  assert.equal(
    allocation.memoryAllocation,
    parsed.routines.flatMap(routine => routine.memoryAllocations)[0]
  );
  assert.equal(
    deallocation.memoryDeallocation,
    parsed.routines.flatMap(routine => routine.memoryDeallocations)[0]
  );
  assert.equal(
    process.process,
    parsed.routines.flatMap(routine => routine.processes)[0]
  );
  for (const operation of [allocation, deallocation, process]) {
    const statement = analysis.nodes.get(operation.parentId);
    assert.equal(statement.kind, 'statement');
    assert.ok(statement.childIds.includes(operation.id));
    assert.ok(statement.range.start <= operation.range.start);
    assert.ok(statement.range.end >= operation.range.end);
  }
});

test('resolves nested pointer fields and deallocates pointer-backed local structures', () => {
  const { documents } = createWorkspace([
    {
      name: 'types.llano',
      text: [
        'Um número es uma estrutura.',
        'Um puntero es uma estrutura com 4 bytes.',
        'Um hRgn es um puntero.',
        'Uma localização es uma estrutura.',
        'Um puntero da localização es um puntero para uma localização.',
        'Uma quantidade de vesrtices es um número.',
        'Uma sesrie de vesrtices conjunto es uma estrutura com',
        '  Uma quantidade de vesrtices e',
        '  Um puntero da localização.',
        'Uma sesrie de vesrtices es um puntero para uma sesrie de vesrtices conjunto.',
        'Uma lista estruturada es uma estrutura.',
        'Uma lista es um puntero para uma lista estruturada.',
        'Um vesrtice es uma lista.',
        'Um polígono es uma lista com uns vesrtices.'
      ].join('\n')
    },
    {
      name: 'routines.llano',
      text: [
        'Rotina para crie uma sesrie de vesrtices usando uns vesrtices:',
        '  Salir.'
      ].join('\n')
    },
    {
      name: 'caller.llano',
      text: [
        'Rotina para crie uma hRgn usando um polígono:',
        '  Crie uma sesrie de vesrtices usando os vesrtices deste polígono.',
        '  Crie uma sesrie de vesrtices com os vesrtices deste polígono.',
        '  Llamar "gdi32.dll" "LPtoDP" com',
        '    O puntero da localização desta sesrie de vesrtices [lppt] e',
        '    La quantidade de vesrtices desta sesrie de vesrtices [c].',
        '  Llamar "gdi32.dll" "CreatePolygonRgn" com',
        '    O puntero da localização desta sesrie de vesrtices [*pptl] e',
        '    La quantidade de vesrtices desta sesrie de vesrtices [cPoint] e',
        '    2 [iMode = WINDING]',
        '  Retornando el hRgn.',
        '  Destrua la sesrie de vesrtices.'
      ].join('\n')
    }
  ]);
  const parsed = documents[2].parsed;
  const caller = parsed.routines[0];
  const processes = caller.processes;
  const deallocation = caller.memoryDeallocations[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.ok(caller.localVariables.some(variable =>
    variable.name.normalizedName === 'sesrie de vesrtices' &&
    variable.type.normalizedName === 'sesrie de vesrtices'
  ));
  assert.equal(processes.length, 2);
  assert.deepEqual(
    processes.map(process =>
      process.fieldAccesses.map(access => access.target.name.name)
    ),
    [
      ['puntero da localização', 'quantidade de vesrtices'],
      ['puntero da localização', 'quantidade de vesrtices']
    ]
  );
  assert.equal(deallocation.type.normalizedName, 'sesrie de vesrtices');
});

test('resolves expressions in external process arguments', () => {
  const source = [
    'Um número es uma estrutura.',
    'Uma string es uma estrutura.',
    'Uma fonte es uma estrutura com um número denominado altura.',
    'La fonte es uma fonte.',
    'La mensagem es "olá".',
    'Rotina para teste:',
    '  Llamar "lib.dll" "func" com',
    '   - La altura desta fonte mais 2 menos 1 vezes 3 dividido por 4 e',
    '     La mensagem junto com "!" seguido de "?" e',
    '     - La altura desta fonte.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const process = parsed.routines[0].processes[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    process.arguments.map(argument => argument.name),
    [
      '- La altura desta fonte mais 2 menos 1 vezes 3 dividido por 4',
      'La mensagem junto com "!" seguido de "?"',
      '- La altura desta fonte'
    ]
  );
  assert.deepEqual(
    process.argumentTypes.map(type => type.name),
    ['fração', 'string', 'número']
  );
  assert.ok(process.fieldAccesses.some(access =>
    access.target.name.name === 'altura'
  ));
});

test('resolves numeric concatenation as one routine argument', () => {
  const declarations = [
    'Um número es uma estrutura.',
    'Uma string es uma estrutura.',
    'Um relatório es uma string.'
  ];
  const conversion = [
    'Rotina para atribua um número para uma string;',
    'Rotina para converta um número para uma string:',
    '  Salir.'
  ];
  const reportRoutines = [
    'Rotina para produza el relatório de informações usando um relatório:',
    '  Salir.',
    'Rotina para produza el relatório de informações usando um número e um segundo número:',
    '  Produza el relatório de informações usando el número seguido de ", " junto com el segundo número.',
    '  Salir.'
  ];
  const parsed = parseTypeDeclarations([
    ...declarations,
    ...conversion,
    ...reportRoutines
  ].join('\n'));
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'produza el relatório de informações usando' &&
    routine.parameters.length === 2
  );
  const call = caller.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call.target.name.normalizedName, 'produza el relatório de informações usando');
  assert.deepEqual(
    call.target.parameters.map(parameter => parameter.type.normalizedName),
    ['relatório']
  );
  assert.deepEqual(
    call.arguments.map(argument => argument.name),
    ['el número seguido de ", " junto com el segundo número']
  );

  const withoutConversion = parseTypeDeclarations([
    ...declarations,
    ...reportRoutines
  ].join('\n'));
  assert.ok(withoutConversion.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('resolves string concatenation with la converted structure field', () => {
  const declarations = [
    'Um número es uma estrutura.',
    'Uma caixa es uma estrutura.',
    'Uma caixa de fonte es uma caixa.',
    'Uma definição da fonte es uma estrutura com uma caixa de fonte.',
    'Uma string es uma estrutura.',
    'Um objeto pdf es uma estrutura.'
  ];
  const appendRoutine = [
    'Rotina para acrescente uma string para um objeto pdf:',
    '  Salir.'
  ];
  const conversion = [
    'Rotina para converta uma caixa para uma string:',
    '  Salir.'
  ];
  const callerRoutine = [
    'Rotina para teste uma definição da fonte e um objeto pdf:',
    '  Acrescente "/FontBBox [" junto com la caixa de fonte desta definição da fonte seguido de "]" para el objeto pdf.'
  ];
  const source = [
    ...declarations,
    ...appendRoutine,
    ...conversion,
    ...callerRoutine
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller?.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call?.target?.name.normalizedName, 'acrescente');
  assert.deepEqual(call?.arguments.map(argument => argument.name), [
    '"/FontBBox [" junto com la caixa de fonte desta definição da fonte seguido de "]"',
    'el objeto pdf'
  ]);
  assert.ok(call?.fieldAccesses?.some(access =>
    access.target.name.name === 'caixa de fonte'
  ));

  const withoutConversion = parseTypeDeclarations([
    ...declarations,
    ...appendRoutine,
    ...callerRoutine
  ].join('\n'));
  assert.ok(withoutConversion.diagnostics.some(diagnostic =>
    diagnostic.message.startsWith('No compatible routine found')
  ));
});

test('resolves unary negative expressions in every routine argument position', () => {
  const source = [
    'Um número es uma estrutura.',
    'O valor es 1.',
    'Rotina para use um número denominado primeiro e um número denominado segundo e um número denominado terceiro:',
    '  Salir.',
    'Rotina para teste:',
    '  Use - O valor e O valor e - O valor.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const call = caller.calls[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call.target.name.normalizedName, 'use');
  assert.deepEqual(
    call.arguments.map(argument => argument.name),
    ['- O valor', 'O valor', '- O valor']
  );
});

test('unary signs do not prevent filtering routine candidates by argument type', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma quantidade de twips es uns twips.',
    'Os twips são uns twips.',
    'Um byte es um número.',
    'Uns bytes são uns bytes.',
    'Rotina para mova um número usando uns números: Salir.',
    'Rotina para mova um número usando uns twips: Salir.',
    'Rotina para mova um número usando uns bytes: Salir.',
    'Rotina para teste:',
    '  Mova 1 usando os twips.',
    '  Mova 1 usando - os twips.',
    '  Salir.'
  ].join('\n');
  let metrics;
  const parsed = parseTypeDeclarations(
    source,
    undefined,
    value => { metrics = value; }
  );
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const calls = caller?.calls ?? [];
  const profiles = metrics.routineResolutionProfile.slowestCalls;
  const candidatesFor = statement =>
    profiles.find(profile =>
      source.slice(profile.rangeStart, profile.rangeEnd)
        .trim()
        .replace(/\.$/u, '') === statement
    )?.candidatesExamined;

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    calls.map(call => call.target?.parameters[1].type.normalizedName),
    ['twips', 'twips']
  );
  assert.equal(
    candidatesFor('Mova 1 usando - os twips'),
    candidatesFor('Mova 1 usando os twips')
  );
});

test('resolves slash-containing names and slash-separated fractions', () => {
  const source = [
    'Um número es uma estrutura.',
    'Um twip es um número.',
    'Uma fração es um número.',
    'La quantidade de twips/pixel es uns twips.',
    'O numerador es um número.',
    'O denominador es um número.',
    'Uma caixa es uma estrutura.',
    'La caixa es uma caixa.',
    'La segunda fração es uma fração.',
    'Rotina para ajuste uma caixa usando um número e um segundo número e um terceiro número e um quarto número:',
    '  Salir.',
    'Rotina para use uma fração:',
    '  Salir.',
    'Rotina para teste:',
    '  Ajuste la caixa usando 0 e la quantidade de twips/pixel e 0 e - la quantidade de twips/pixel.',
    '  Atribua 3/4 para la segunda fração.',
    '  Atribua el numerador / el denominador para la segunda fração.',
    '  Use 6 dividido por 2.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const caller = parsed.routines.find(routine =>
    routine.name.normalizedName === 'teste'
  );
  const [call, fractionCall] = caller.calls;

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(call.target.name.normalizedName, 'ajuste');
  assert.equal(fractionCall.target.name.normalizedName, 'use');
  assert.equal(
    fractionCall.target.parameters[0].type.normalizedName,
    'fração'
  );
  assert.equal(caller.assignments[0].expression.kind, 'operand');
  assert.equal(caller.assignments[0].expression.text, '3/4');
  assert.equal(caller.assignments[1].expression.operator, '/');
  assert.equal(
    caller.calls[0].arguments[2].name,
    'la quantidade de twips/pixel'
  );
  assert.deepEqual(
    call.arguments.map(argument => argument.name),
    [
      'la caixa',
      '0',
      'la quantidade de twips/pixel',
      '0',
      '- la quantidade de twips/pixel'
    ]
  );
  assert.ok(call.variableAccesses.some(access =>
    access.reference.name === 'quantidade de twips/pixel'
  ));
});

test('resolves internal function pointers through nested pointer fields', () => {
  const source = [
    'Um puntero es uma estrutura com 4 bytes.',
    'Rotina para finalize um sintetizador de voz:',
    '  Llamar el Release desta VTable deste sintetizador de voz com el sintetizador de voz.',
    'Um sintetizador de voz es um puntero para um objeto sintetizador de voz.',
    'Um objeto sintetizador de voz es uma estrutura com um identificador VTable denominado VTable.',
    'Um identificador VTable es um puntero para um sintetizador de voz VTable.',
    'Um sintetizador de voz VTable es uma estrutura com um puntero denominado Release.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const process = parsed.routines.flatMap(routine => routine.processes)[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(process?.kind, 'internal');
  assert.deepEqual(
    process?.fieldAccesses.map(access => access.target.name.name),
    ['VTable', 'Release']
  );
});

test('resolves function pointers through indented types and nested pointer fields', () => {
  const source = [
    'Um puntero es uma estrutura.',
    'Um IStream es um puntero para um IStream object.',
    'Um IStream object es uma estrutura com um IStream VTable denominado VTable.',
    'Um IStream VTable es um puntero para um IStream VTable conjunto.',
    '  Um IStream VTable conjunto es uma estrutura com',
    '    Um puntero denominado Release.',
    'Rotina para libere um IStream:',
    '  Llamar el Release deste VTable deste IStream com el IStream.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const process = parsed.routines.flatMap(routine => routine.processes)[0];

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(process?.kind, 'internal');
  assert.deepEqual(
    process?.fieldAccesses.map(access => access.target.name.name),
    ['VTable', 'Release']
  );
});

test('projects decoded-literal and push instructions as typed statements', () => {
  const source = [
    'Um byte não assinado es um byte.',
    'Uma sequência es uma estrutura.',
    'Uma palavra es uma estrutura.',
    'Uma contagem es uma palavra.',
    'Um número es um byte não assinado.',
    'O valor es um número.',
    'La sequência es uma sequência.',
    'para llamar:',
    '  Intel $ff.',
    '  Push el valor.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const nodes = [...analysis.nodes.values()];

  const decode = nodes.find(node => node.kind === 'decode-instruction');
  const push = nodes.find(node => node.kind === 'push-instruction');

  assert.equal(decode.simpleInstruction.literal.kind, 'hexadecimal');
  assert.equal(decode.simpleInstruction.literal.text, '$ff');
  assert.equal(decode.simpleInstruction.isValid, true);
  assert.equal(push.simpleInstruction.isValid, true);
  assert.equal(push.simpleInstruction.variableAccesses.length, 1);
  const pushedVariable = push.simpleInstruction.variableAccesses[0];
  assert.equal(
    source.slice(pushedVariable.reference.range.start, pushedVariable.reference.range.end),
    'valor'
  );
  assert.ok(analysis.references.some(reference =>
    reference.kind === 'variable' &&
    reference.range.start === pushedVariable.reference.range.start
  ));
  assert.ok(nodes.some(node =>
    node.kind === 'variable-access' &&
    node.variableAccess === pushedVariable
  ));
});

test('preserves structured conditional targets and expression operators', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Um subtexto es uma string.',
    'O subtexto es um subtexto.',
    'O segmento es um subtexto.',
    'Um número es uma estrutura.',
    'O valor es um número.',
    'para faça algo:',
    '  Se el segmento for igual ao subtexto,',
    '    salir.',
    '  Atribua -1 mais +2 para el valor.',
    'para determine se uma string es igual la uma segunda string:',
    '  Diga sim.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const nodes = [...analysis.nodes.values()];
  const condition = nodes.find(node => node.kind === 'condition-expression');
  const conditional = nodes.find(node => node.kind === 'conditional');

  assert.ok(condition?.conditionExpression);
  assert.equal(
    conditional?.conditional,
    parsed.routines.flatMap(routine => routine.conditionals)[0]
  );
  assert.equal(
    condition.conditionExpression.condition.name,
    'el segmento for igual ao subtexto'
  );
  assert.ok(condition.conditionExpression.target);
  assert.equal(
    condition.conditionExpression.predicateCall.target,
    condition.conditionExpression.target
  );
  assert.deepEqual(
    condition.conditionExpression.predicateCall.arguments,
    condition.conditionExpression.arguments
  );
  const parentById = new Map(nodes.map(node => [node.id, node]));
  let ancestor = nodes.find(node =>
    node.kind === 'routine-call' &&
    node.routineCall?.target === condition.conditionExpression.target
  );
  let hasConditionAncestor = false;
  while (ancestor) {
    hasConditionAncestor ||= ancestor.id === condition.id;
    ancestor = ancestor.parentId === undefined
      ? undefined
      : parentById.get(ancestor.parentId);
  }
  assert.equal(hasConditionAncestor, true);
  assert.equal(condition.conditionExpression.arguments.length, 2);
  for (const argument of condition.conditionExpression.arguments) {
    const argumentNodes = nodes.filter(node =>
      node.kind === 'argument' &&
      node.range.start === argument.range.start &&
      node.range.end === argument.range.end
    );
    assert.equal(argumentNodes.length, 1);
    assert.equal(parentById.get(argumentNodes[0].parentId).kind, 'routine-call');
  }

  const binary = nodes.find(node =>
    node.kind === 'binary-expression' && node.expression?.operator === 'mais'
  );
  const unaryOperators = nodes
    .filter(node => node.kind === 'unary-expression')
    .map(node => node.expression.operator);
  assert.ok(binary);
  assert.equal(
    source.slice(
      binary.expression.operatorRange.start,
      binary.expression.operatorRange.end
    ),
    'mais'
  );
  assert.ok(unaryOperators.includes('-'));
  assert.ok(unaryOperators.includes('+'));
  for (const unary of nodes.filter(node =>
    node.kind === 'unary-expression'
  )) {
    assert.equal(
      source.slice(
        unary.expression.operatorRange.start,
        unary.expression.operatorRange.end
      ),
      unary.expression.operator
    );
  }
});

test('preserves every parsed expression operator as an exact AST range', () => {
  const operators = [
    'mais',
    'menos',
    'vezes',
    'dividido por',
    'junto com',
    'seguido de'
  ];
  const source = [
    'O número es um byte.',
    'Rotina para calcule:',
    ...operators.map(operator =>
      `  Atribua 1 ${operator} 2 para el número.`
    ),
    '  Atribua -1 para el número.',
    '  Atribua +2 para el número.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const expressions = [...analysis.nodes.values()]
    .filter(node => node.kind === 'binary-expression')
    .map(node => node.expression);
  const unaryExpressions = [...analysis.nodes.values()]
    .filter(node => node.kind === 'unary-expression')
    .map(node => node.expression);

  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(
    expressions.map(expression => [
      expression.operator,
      source.slice(
        expression.operatorRange.start,
        expression.operatorRange.end
      )
    ]),
    operators.map(operator => [operator, operator])
  );
  assert.deepEqual(
    unaryExpressions.map(expression => [
      expression.operator,
      source.slice(
        expression.operatorRange.start,
        expression.operatorRange.end
      )
    ]),
    [['-', '-'], ['+', '+']]
  );
});

test('segments expression operands into source text and resolved references', () => {
  const source = [
    'Um byte es um byte.',
    'para calcule usando um byte denominado valor:',
    '  Atribua el valor mais 2 para el valor.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const operandNodes = [...analysis.nodes.values()].filter(node =>
    node.kind === 'expression-operand'
  );
  const operandWithReference = operandNodes.find(node =>
    node.expressionOperandParts?.some(part => part.kind === 'reference')
  );

  assert.deepEqual(parsed.diagnostics, []);
  assert.ok(operandWithReference);
  for (const operand of operandNodes) {
    const parts = operand.expressionOperandParts;
    assert.ok(parts);
    assert.equal(
      parts.map(part => part.text).join(''),
      operand.expression.text
    );
    assert.equal(parts[0].range.start, operand.range.start);
    assert.equal(parts.at(-1).range.end, operand.range.end);
    for (const part of parts) {
      assert.equal(
        source.slice(part.range.start, part.range.end),
        part.text
      );
      if (part.kind === 'reference') {
        assert.ok(analysis.getSymbol(part.reference));
      }
    }
  }
});

test('keeps rejected nested conditionals as diagnosed source ranges', () => {
  const source = [
    'Rotina para foo:',
    '  Se inexistente,',
    '    Se tambesm inexistente,',
    '      Bar;',
    '    Salir.',
    'Rotina para bar:',
    '  Salir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const conditionals = [...analysis.nodes.values()].filter(node =>
    node.kind === 'conditional'
  );
  const conditionExpressions = [...analysis.nodes.values()].filter(node =>
    node.kind === 'condition-expression'
  );
  const nestedDiagnostic = [...analysis.nodes.values()].find(node =>
    node.kind === 'parser-diagnostic' &&
    node.parserDiagnostic?.message === 'Conditional blocks cannot be nested.'
  );

  assert.equal(conditionals.length, 1);
  assert.equal(conditionExpressions.length, 1);
  assert.ok(conditionExpressions[0].conditionExpression);
  assert.ok(nestedDiagnostic);
  assert.equal(
    source.slice(
      nestedDiagnostic.range.start,
      nestedDiagnostic.range.end
    ),
    'Se'
  );
});

test.skip('projects explicit loop bodies and nested conditional bodies', () => {
  const source = [
    'Uma string es uma estrutura.',
    'Rotina para faça algo:',
    '  Atribua "antes" para uma string denominada antes.',
    '  Laço.',
    '    Atribua "dentro" para uma string denominada dentro.',
    '    Se válido, repetir.',
    '    Interrumpir.',
    '  Repetir.',
    '  Atribua "depois" para uma string denominada depois.',
    'Rotina para determine se válido:',
    '  Diga sim.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const routine = parsed.routines[0];
  const routineNode = [...analysis.nodes.values()].find(node =>
    node.kind === 'routine-declaration' &&
    node.routineDeclaration === routine
  );
  const routineBody = analysis.nodes.get(routineNode.childIds.find(childId =>
    analysis.nodes.get(childId).kind === 'routine-body'
  ));
  const loop = [...analysis.nodes.values()].find(node =>
    node.kind === 'loop-block'
  );
  const loopBody = analysis.nodes.get(loop.childIds.find(childId =>
    analysis.nodes.get(childId).kind === 'loop-body'
  ));
  const conditional = [...analysis.nodes.values()].find(node =>
    node.kind === 'conditional'
  );
  const conditionalBody = analysis.nodes.get(
    conditional.childIds.find(childId =>
      analysis.nodes.get(childId).kind === 'conditional-body'
    )
  );
  const statementText = statement => source.slice(
    statement.range.start,
    statement.range.end
  );
  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(routine.loopBlocks.length, 1);
  assert.equal(routine.loopBlocks[0].kind, 'explicit');
  assert.equal(routine.loopBlocks[0].complete, true);
  assert.equal(
    source.slice(
      routine.loopBlocks[0].startInstruction.range.start,
      routine.loopBlocks[0].endInstruction.range.end
    ),
    'Laço.\n    Atribua "dentro" para uma string denominada dentro.\n' +
      '    Se válido, repetir.\n    Interrumpir.\n  Repetir'
  );
  assert.equal(loop.parentId, routineBody.id);
  assert.equal(loopBody.parentId, loop.id);
  assert.equal(conditional.parentId, loopBody.id);
  assert.equal(conditionalBody.parentId, conditional.id);
  assert.ok(loop.childIds
    .map(childId => analysis.nodes.get(childId))
    .some(statement => statement.kind === 'statement' &&
    statementText(statement).startsWith('Laço')
    ));
  assert.ok(conditionalBody.childIds
    .map(childId => analysis.nodes.get(childId))
    .some(statement => statement.kind === 'statement' &&
      statementText(statement) === 'repetir'));
  const outerStatements = routineBody.childIds
    .map(childId => analysis.nodes.get(childId))
    .filter(node => node.kind === 'statement');
  assert.ok(outerStatements.some(statement =>
    statementText(statement).startsWith('Atribua "antes"')
  ));
  assert.ok(outerStatements.some(statement =>
    statementText(statement).startsWith('Atribua "depois"')
  ));

  for (const node of analysis.nodes.values()) {
    if (node.parentId === undefined) {
      continue;
    }
    const parent = analysis.nodes.get(node.parentId);
    assert.ok(parent.range.start <= node.range.start);
    assert.ok(parent.range.end >= node.range.end);
  }
});

test('models implicit and incomplete loop bodies without inventing delimiters', () => {
  const implicitSource = [
    'Rotina para faça algo:',
    '  Se válido, repetir.',
    '  Atribua 1 mais 2 para uma quantidade.',
    '  Repetir.'
  ].join('\n');
  const implicitParsed = parseTypeDeclarations(implicitSource);
  const implicitAnalysis = getDocumentAnalysis(
    implicitParsed,
    implicitSource.length
  );
  const implicitLoop = [...implicitAnalysis.nodes.values()].find(node =>
    node.kind === 'loop-block'
  );
  const implicitRoutine = implicitParsed.routines[0];

  assert.equal(implicitRoutine.loopBlocks.length, 1);
  assert.equal(implicitRoutine.loopBlocks[0].kind, 'implicit');
  assert.equal(implicitRoutine.loopBlocks[0].complete, true);
  assert.deepEqual(implicitRoutine.loopBlocks[0].range, implicitRoutine.bodyRange);
  assert.ok(implicitLoop);

  const incompleteSource = [
    'Rotina para faça algo:',
    '  Laço.',
    '  Atribua 1 mais 2 para uma quantidade.'
  ].join('\n');
  const incompleteParsed = parseTypeDeclarations(incompleteSource);
  const incompleteRoutine = incompleteParsed.routines[0];
  const incompleteAnalysis = getDocumentAnalysis(
    incompleteParsed,
    incompleteSource.length
  );
  const incompleteLoop = [...incompleteAnalysis.nodes.values()].find(node =>
    node.kind === 'loop-block'
  );

  assert.equal(incompleteRoutine.loopBlocks.length, 1);
  assert.equal(incompleteRoutine.loopBlocks[0].kind, 'explicit');
  assert.equal(incompleteRoutine.loopBlocks[0].complete, false);
  assert.equal(
    incompleteRoutine.loopBlocks[0].range.end,
    incompleteRoutine.bodyRange.end
  );
  assert.equal(incompleteLoop.routineLoopBlock.complete, false);
});

test.skip('nests explicit loop blocks and assigns statements to their nearest body', () => {
  const source = [
    'Rotina para faça algo:',
    '  Laço.',
    '    Atribua 1 mais 2 para uma quantidade.',
    '    Laço.',
    '      Atribua 3 mais 4 para uma quantidade.',
    '    Repetir.',
    '    Atribua 5 mais 6 para uma quantidade.',
    '  Repetir.'
  ].join('\n');
  const parsed = parseTypeDeclarations(source);
  const analysis = getDocumentAnalysis(parsed, source.length);
  const loops = [...analysis.nodes.values()]
    .filter(node => node.kind === 'loop-block')
    .sort((first, second) => first.range.start - second.range.start);
  const loopBodies = loops.map(loop => analysis.nodes.get(
    loop.childIds.find(childId =>
      analysis.nodes.get(childId).kind === 'loop-body'
    )
  ));
  const routineBody = [...analysis.nodes.values()].find(node =>
    node.kind === 'routine-body'
  );
  const statementText = statement => source.slice(
    statement.range.start,
    statement.range.end
  );
  const statements = body => body.childIds
    .map(childId => analysis.nodes.get(childId))
    .filter(node => node.kind === 'statement');

  assert.deepEqual(parsed.diagnostics, []);
  assert.equal(loops.length, 2);
  assert.equal(loops[0].parentId, routineBody.id);
  assert.equal(loopBodies[0].parentId, loops[0].id);
  assert.equal(loops[1].parentId, loopBodies[0].id);
  assert.equal(loopBodies[1].parentId, loops[1].id);
  assert.ok(loops[0].range.start <= loops[1].range.start);
  assert.ok(loops[0].range.end >= loops[1].range.end);
  for (const [index, loop] of loops.entries()) {
    const closingInstruction = loop.childIds
      .map(childId => analysis.nodes.get(childId))
      .find(child => child.kind === 'statement' &&
        statementText(child).startsWith('Repetir'));
    assert.ok(closingInstruction);
    assert.equal(
      statements(loopBodies[index]).includes(closingInstruction),
      false
    );
  }
  assert.ok(loops[1].childIds
    .map(childId => analysis.nodes.get(childId))
    .some(statement => statement.kind === 'statement' &&
      statementText(statement).startsWith('Laço')
  ));
  assert.ok(statements(loopBodies[0]).some(statement =>
    statementText(statement).startsWith('Atribua 5')
  ));
  assert.ok(statements(loopBodies[1]).some(statement =>
    statementText(statement).startsWith('Atribua 3')
  ));
  assert.equal(
    statements(loopBodies[0]).some(statement =>
      statementText(statement).startsWith('Atribua 3')
    ),
    false
  );
});
