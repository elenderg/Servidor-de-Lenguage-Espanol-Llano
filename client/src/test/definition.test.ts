/* --------------------------------------------------------------------------------------------
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License. See License.txt in the project root for license information.
 * ------------------------------------------------------------------------------------------ */

import * as vscode from 'vscode';
import * as assert from 'assert';
import { unlink, writeFile } from 'node:fs/promises';
import {
  activate,
  getDocPath,
  getDocUri,
  setTestContent,
  waitForDiagnosticsUpdate
} from './helper';

function typeName(value: number): string {
  let suffix = '';
  do {
    suffix = String.fromCharCode(97 + value % 26) + suffix;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return `tipo${suffix}`;
}

suite('Español Llano definitions', () => {
  const docUri = getDocUri('definitions/definition.llano');

  // Symbols, navigation, and workspace references.
  test('Provides document symbols for an open source document', async () => {
    await activate(docUri);
    const missingType = `tipoAusente${Date.now()}`;
    const diagnosticsUpdated = waitForDiagnosticsUpdate(
      docUri,
      diagnostics => diagnostics.some(diagnostic =>
        diagnostic.message === `Unknown base type "${missingType}".`
      )
    );
    await setTestContent([
      'Un tipo es un byte.',
      `Uma sonda es un ${missingType}.`
    ].join('\n'));
    await diagnosticsUpdated;

    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );

    assert.ok(symbols?.some(symbol => symbol.name === 'tipo'));
  });

  test('Completes declared symbols and locates routine implementations', async () => {
    await activate(docUri);
    const source = [
      'Uma caixa es uma estrutura com un byte denominado idade.',
      'La janela es uma caixa.',
      'Uma testeCompletion es un tipoCompletionAusente.',
      'Rotina para centralize uma caixa:',
      '  Salir.',
      'Rotina para teste:',
      '  Atribua 0 para un byte denominado total.',
      '  Centralize la janela.',
      '  '
    ].join('\n');
    const diagnosticsUpdated = waitForDiagnosticsUpdate(
      docUri,
      diagnostics => diagnostics.some(diagnostic =>
        diagnostic.message ===
        'Unknown base type "tipoCompletionAusente".'
      )
    );
    await setTestContent(source);
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const completionResult = await vscode.commands.executeCommand<
      vscode.CompletionList | vscode.CompletionItem[]
    >(
      'vscode.executeCompletionItemProvider',
      docUri,
      document.positionAt(document.getText().length)
    );
    const completions = Array.isArray(completionResult)
      ? completionResult
      : completionResult?.items ?? [];
    const labels = new Set(completions.map(item => item.label));
    assert.ok(labels.has('caixa'));
    assert.ok(labels.has('idade'));
    assert.ok(labels.has('janela'));
    assert.ok(labels.has('centralize'));
    assert.ok(labels.has('total'));

    const implementationResults =
      await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeImplementationProvider',
        docUri,
        document.positionAt(document.getText().indexOf('Centralize') + 1)
      );
    assert.equal(implementationResults?.length, 1);
    assert.equal(implementationResults[0].uri.toString(), docUri.toString());
    assert.match(
      document.getText(implementationResults[0].range),
      /Salir\./u
    );

    const routineHover = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      docUri,
      document.positionAt(document.getText().indexOf('centralize') + 1)
    );
    const routineHoverText = routineHover?.[0]?.contents.map(content =>
      typeof content === 'string' ? content : content.value
    ).join('\n') ?? '';
    assert.match(routineHoverText, /Rotina para centralize/u);
    assert.match(routineHoverText, /Parâmetros: un\(la\) caixa/u);

    const localHover = await vscode.commands.executeCommand<vscode.Hover[]>(
      'vscode.executeHoverProvider',
      docUri,
      document.positionAt(document.getText().indexOf('total') + 1)
    );
    const localHoverText = localHover?.[0]?.contents.map(content =>
      typeof content === 'string' ? content : content.value
    ).join('\n') ?? '';
    assert.match(localHoverText, /Variável local/u);
    assert.match(localHoverText, /Tipo: `byte`/u);
  });

  test('Resolves declarations and diagnostics from sibling source files', async () => {
    await activate(docUri);
    const externalPath = getDocPath('definitions/cross-file-types.llano');
    const externalUri = vscode.Uri.file(externalPath);
    await writeFile(externalPath, [
      'Un caractere es un byte.',
      'O símbolo externo es un caractere.',
      'para conte un caractere:',
      '  Salir.'
    ].join('\n'), 'latin1');
    const diagnosticsUpdated = waitForDiagnosticsUpdate(
      docUri,
      diagnostics => diagnostics.some(diagnostic =>
        diagnostic.message === 'Routine "marcador de sincronização" has no statements.'
      )
    );

    try {
      await setTestContent([
        'Uma letra es un caractere.',
        'O símbolo local es un caractere.',
        'Rotina para teste:',
        '  Conte un caractere.',
        '  Atribua 1 para el símbolo externo.',
        'para marcador de sincronização:'
      ].join('\n'));
      await diagnosticsUpdated;

      const document = await vscode.workspace.openTextDocument(docUri);
      const text = document.getText();
      const diagnostics = vscode.languages.getDiagnostics(docUri);
      assert.deepEqual(
        diagnostics.filter(diagnostic =>
          /Unknown (base type|global variable type|variable)|No compatible routine found/u
            .test(diagnostic.message)
        ),
        []
      );

      const typeOffset = text.indexOf('caractere');
      const typeDefinitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(typeOffset + 2)
      );
      assert.ok(typeDefinitions);
      assert.equal(typeDefinitions[0].uri.toString(), externalUri.toString());

      const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeTypeDefinitionProvider',
        docUri,
        document.positionAt(text.indexOf('símbolo local') + 2)
      );
      assert.ok(typeDefinition);
      assert.equal(typeDefinition[0].uri.toString(), externalUri.toString());

      const routineOffset = text.indexOf('Conte') + 1;
      const routineDefinitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(routineOffset)
      );
      assert.ok(routineDefinitions);
      assert.equal(routineDefinitions[0].uri.toString(), externalUri.toString());
      const routineImplementations =
        await vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeImplementationProvider',
          docUri,
          document.positionAt(routineOffset)
        );
      assert.equal(routineImplementations?.length, 1);
      assert.equal(
        routineImplementations[0].uri.toString(),
        externalUri.toString()
      );

      const variableOffset = text.lastIndexOf('símbolo externo') + 3;
      const variableDefinitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(variableOffset)
      );
      assert.ok(variableDefinitions);
      assert.equal(variableDefinitions[0].uri.toString(), externalUri.toString());

      const variableHover = await vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider',
        docUri,
        document.positionAt(variableOffset)
      );
      const variableHoverText = variableHover?.[0]?.contents.map(content =>
        typeof content === 'string' ? content : content.value
      ).join('\n') ?? '';
      assert.match(variableHoverText, /\*\*símbolo externo\*\*/u);
      assert.match(variableHoverText, /Variável global/u);
      assert.match(variableHoverText, /Tipo: `caractere`/u);
    } finally {
      await unlink(externalPath);
    }
  });

  test('Diagnoses duplicate type declarations across sibling source files', async () => {
    await activate(docUri);
    const typeName = `tipoDuplicado${Date.now()}`;
    const externalPath = getDocPath('definitions/duplicate-type-test.llano');
    const externalUri = vscode.Uri.file(externalPath);
    await writeFile(
      externalPath,
      `Un ${typeName} es un byte.`,
      'latin1'
    );
    let externalDocument: vscode.TextDocument | undefined;

    try {
      externalDocument = await vscode.workspace.openTextDocument(externalUri);
      const isDuplicateDiagnostic = (
        diagnostics: readonly vscode.Diagnostic[]
      ) => diagnostics.some(diagnostic =>
        diagnostic.message ===
        `Identificador "${typeName}" (type) já declarado en el diretório.`
      );
      const duplicateDiagnosticUpdated = new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          listener.dispose();
          reject(new Error('Timed out waiting for la duplicate declaration diagnostic.'));
        }, 15000);
        const listener = vscode.languages.onDidChangeDiagnostics(event => {
          const hasDuplicate = event.uris.some(uri =>
            isDuplicateDiagnostic(vscode.languages.getDiagnostics(uri))
          );
          if (hasDuplicate) {
            clearTimeout(timeout);
            listener.dispose();
            resolve();
          }
        });
      });

      await setTestContent(`Un ${typeName} es un byte.`);
      await duplicateDiagnosticUpdated;

      const diagnostics = [
        ...vscode.languages.getDiagnostics(docUri),
        ...vscode.languages.getDiagnostics(externalUri)
      ].filter(diagnostic =>
        diagnostic.message ===
        `Identificador "${typeName}" (type) já declarado en el diretório.`
      );
      assert.equal(diagnostics.length, 1);
      assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Error);
    } finally {
      if (externalDocument) {
        await vscode.window.showTextDocument(externalDocument);
        await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      }
      await unlink(externalPath);
    }
  });

  test('Keeps invalid-call diagnostics consistent when routine headers have indentation', async () => {
    await activate(docUri);
    const unindentedPath = getDocPath('definitions/routine-unindented.llano');
    const indentedPath = getDocPath('definitions/routine-indented.llano');
    const unindentedUri = vscode.Uri.file(unindentedPath);
    const indentedUri = vscode.Uri.file(indentedPath);
    const routine = 'para faça algo com un caractere: Foo.';
    await writeFile(
      unindentedPath,
      `Un caractere es un byte. ${routine}`,
      'latin1'
    );
    await writeFile(
      indentedPath,
      `Un caractere es un byte.       ${routine}`,
      'latin1'
    );

    try {
      const unindentedDiagnosticsUpdated = waitForDiagnosticsUpdate(unindentedUri);
      const unindentedDocument = await vscode.workspace.openTextDocument(unindentedUri);
      await vscode.window.showTextDocument(unindentedDocument);
      await unindentedDiagnosticsUpdated;
      const unindentedDiagnostics = vscode.languages.getDiagnostics(unindentedUri);

      const indentedDiagnosticsUpdated = waitForDiagnosticsUpdate(indentedUri);
      const indentedDocument = await vscode.workspace.openTextDocument(indentedUri);
      await vscode.window.showTextDocument(indentedDocument);
      await indentedDiagnosticsUpdated;
      const indentedDiagnostics = vscode.languages.getDiagnostics(indentedUri);

      const invalidCallMessages = (diagnostics: readonly vscode.Diagnostic[]) =>
        diagnostics
          .map(diagnostic => diagnostic.message)
          .filter(message => message.startsWith('No compatible routine found for '));
      assert.deepEqual(invalidCallMessages(unindentedDiagnostics), [
        'No compatible routine found for "Foo".'
      ]);
      assert.deepEqual(
        invalidCallMessages(indentedDiagnostics),
        invalidCallMessages(unindentedDiagnostics)
      );
    } finally {
      await unlink(unindentedPath);
      await unlink(indentedPath);
    }
  });

  test('Resolves la multi-word type name without confusing similar names', async () => {
    await activate(docUri);
    const document = await vscode.workspace.openTextDocument(docUri);
    assert.equal(document.languageId, 'llano');
    assert.equal(
      vscode.workspace.getConfiguration('files', document).get('encoding'),
      'windows1252'
    );

    const source = [
      'Un carro branco es uma estrutura.',
      'Un tipo de carro es un carro branco.',
      'Un carro azul es un byte.',
      'Un transporte es un carro azul.'
    ].join('\n');
    await setTestContent(source);

    const referenceOffset = document.getText().indexOf('branco', document.getText().indexOf('\n')) + 2;
    const position = document.positionAt(referenceOffset);
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      position
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(0, 3),
      new vscode.Position(0, 15)
    ));
  });

  test('Shows documentation for primitive byte and structure types on hover', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Uma pessoa es uma estrutura com un byte denominado idade.',
      'O usuário es uma pessoa.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const hoverAt = async (term: string): Promise<vscode.Hover[] | undefined> => {
      const offset = text.indexOf(term);
      return vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider',
        docUri,
        document.positionAt(offset + 1)
      );
    };
    const hoverText = (hover: vscode.Hover | undefined): string =>
      hover?.contents.map(content =>
        typeof content === 'string' ? content : content.value
      ).join('\n') ?? '';

    const byteHover = (await hoverAt('byte'))?.[0];
    assert.ok(byteHover);
    assert.match(hoverText(byteHover), /Representa un valor inteiro sem sinal de 8 bits/u);
    assert.match(hoverText(byteHover), /`0` la `255`/u);
    assert.match(hoverText(byteHover), /`1 byte`/u);

    const structureHover = (await hoverAt('estrutura'))?.[0];
    assert.ok(structureHover);
    assert.match(hoverText(structureHover), /tipo de dado composto/u);
    assert.match(hoverText(structureHover), /Permite agrupar diferentes campos/u);

    const typeHover = (await hoverAt('pessoa'))?.[0];
    assert.ok(typeHover);
    assert.match(hoverText(typeHover), /\*\*pessoa\*\*/u);
    assert.match(hoverText(typeHover), /Tipo base: `estrutura`/u);
    assert.match(hoverText(typeHover), /`byte` idade/u);

    const fieldHover = (await hoverAt('idade'))?.[0];
    assert.ok(fieldHover);
    assert.match(hoverText(fieldHover), /\*\*idade\*\*/u);
    assert.match(hoverText(fieldHover), /Tipo: `byte`/u);

    const variableHover = (await hoverAt('usuário'))?.[0];
    assert.ok(variableHover);
    assert.match(hoverText(variableHover), /\*\*usuário\*\*/u);
    assert.match(hoverText(variableHover), /Variável global/u);
    assert.match(hoverText(variableHover), /Tipo: `pessoa`/u);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Shows documentation for naming and memory instructions on hover', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un tipo es uma estrutura com',
      '  Un byte denominado nome,',
      '  Un byte denominada descrição,',
      '  Uns bytes denominados valores,',
      '  Unas estruturas denominadas estruturas.',
      'Un puntero es uma estrutura.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura.',
      'Unas listas são uma estrutura.',
      'Uma imagem es uma lista.',
      'La imagem es uma imagem.',
      'Rotina para use un byte denominado x:',
      '  Privatizar el x.',
      '  Push el x original.',
      'Rotina para asigne:',
      '  Asignar memoria para un puntero.',
      '  Asignar memoria para la imagem.',
      '  Asignar memoria para umas listas.',
      '  Desassocie el puntero.',
      '  Desaloque la imagem.',
      '  Destrua as listas.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const hoverAt = async (term: string, offset = 1): Promise<string> => {
      const start = text.indexOf(term);
      assert.notEqual(start, -1, `Expected source to contain "${term}"`);
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider',
        docUri,
        document.positionAt(start + offset)
      );
      return hovers?.[0]?.contents.map(content =>
        typeof content === 'string' ? content : content.value
      ).join('\n') ?? '';
    };

    for (const word of [
      'denominado',
      'denominada',
      'denominados',
      'denominadas'
    ]) {
      assert.match(await hoverAt(word), /nomeiam campos de estruturas/u);
    }

    for (const term of [
      'Asignar memoria para un puntero',
      'Asignar memoria para la imagem',
      'Asignar memoria para umas listas'
    ]) {
      const hover = await hoverAt(term);
      assert.match(hover, /aloca memoria para un parâmetro/u);
      assert.match(hover, /`puntero`, `lista` ou `listas`/u);
    }
    assert.match(await hoverAt('Desassocie el puntero'), /liberam la memoria previamente alocada/u);
    assert.match(await hoverAt('Desaloque la imagem'), /liberam la memoria previamente alocada/u);
    assert.match(await hoverAt('Destrua as listas'), /liberam la memoria previamente alocada/u);
    assert.match(await hoverAt('original'), /acessa la cópia de uma variable ou parâmetro/u);
  });

  test('Resolves definitions of global variables in assignment targets', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'La variable global es un byte.',
      'rotina para faça algo:',
      '  Atribua 1 para la variable global.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const usageOffset = text.lastIndexOf('variable global') + 4;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(usageOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(0, 2),
      new vscode.Position(0, 17)
    ));
  });

  test.skip('Resolves local variable declarations and references in Go to Definition', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un contador es un byte.',
      'rotina para exemplifique:',
      '  Foo un contador.',
      '  Atribua 0 para un contador denominado segundo contador.',
      '  Foo para el segundo contador.',
      'para foo un contador:',
      '  Salir.',
      'para foo para un contador:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const declarationOffset = text.indexOf('segundo contador');
    const usageOffset = text.lastIndexOf('segundo contador');
    const definitionAt = async (offset: number): Promise<vscode.Location[] | undefined> =>
      vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset + 2)
      );
    const expectedRange = new vscode.Range(
      document.positionAt(declarationOffset),
      document.positionAt(declarationOffset + 'segundo contador'.length)
    );

    for (const definitions of [
      await definitionAt(declarationOffset),
      await definitionAt(usageOffset)
    ]) {
      assert.ok(definitions);
      assert.equal(definitions.length, 1);
      assert.deepEqual(definitions[0].range, expectedRange);
    }

    const typeDefinitionAt = async (
      offset: number
    ): Promise<vscode.Location[] | undefined> =>
      vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeTypeDefinitionProvider',
        docUri,
        document.positionAt(offset + 2)
      );
    for (const typeDefinitions of [
      await typeDefinitionAt(declarationOffset),
      await typeDefinitionAt(usageOffset)
    ]) {
      assert.ok(typeDefinitions);
      assert.equal(typeDefinitions.length, 1);
      assert.deepEqual(typeDefinitions[0].range, new vscode.Range(
        new vscode.Position(0, 3),
        new vscode.Position(0, 11)
      ));
    }
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves type definitions for global variables and structure fields', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const source = [
      'Uma string es uma estrutura.',
      'Un número es uma estrutura.',
      '',
      'Uma pessoa es uma estrutura com',
      '  Uma string denominada nome,',
      '  Un número denominado idade,',
      '  Un endereço.',
      '',
      'Un endereço es uma estrutura com',
      '  Uma string denominada logradouro,',
      '  Un número denominado número da casa.',
      '',
      'O cliente es uma pessoa.',
      '',
      'Rotina para consuma uma pessoa:',
      '  Salir.',
      '',
      'Rotina para exemplifique:',
      '  Consuma el cliente.',
      '  Atribua "João" para el nome de el cliente.',
      '  Atribua "Rua Joses da Silva" para el logradouro de el endereço de el cliente.'
    ].join('\n');
    await setTestContent(source);
    await diagnosticsUpdated;
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const typeDefinitionAt = async (offset: number): Promise<vscode.Location[] | undefined> =>
      vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeTypeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );

    const globalDeclarationName = text.indexOf('cliente');
    const globalTypeDefinition = await typeDefinitionAt(globalDeclarationName + 2);
    assert.ok(globalTypeDefinition);
    assert.equal(globalTypeDefinition.length, 1);
    assert.deepEqual(globalTypeDefinition[0].range, new vscode.Range(
      new vscode.Position(3, 4),
      new vscode.Position(3, 10)
    ));

    const globalReferenceName = text.lastIndexOf('cliente');
    const globalReferenceTypeDefinition = await typeDefinitionAt(globalReferenceName + 2);
    assert.ok(globalReferenceTypeDefinition);
    assert.equal(globalReferenceTypeDefinition.length, 1);
    assert.deepEqual(globalReferenceTypeDefinition[0].range, new vscode.Range(
      new vscode.Position(3, 4),
      new vscode.Position(3, 10)
    ));

    const routineCallVariable = text.indexOf('cliente.', text.indexOf('Consuma'));
    const routineCallTypeDefinition = await typeDefinitionAt(routineCallVariable + 2);
    assert.ok(routineCallTypeDefinition);
    assert.equal(routineCallTypeDefinition.length, 1);
    assert.deepEqual(routineCallTypeDefinition[0].range, new vscode.Range(
      new vscode.Position(3, 4),
      new vscode.Position(3, 10)
    ));

    const fieldName = text.lastIndexOf('logradouro');
    const fieldTypeDefinition = await typeDefinitionAt(fieldName + 2);
    assert.ok(fieldTypeDefinition);
    assert.equal(fieldTypeDefinition.length, 1);
    assert.deepEqual(fieldTypeDefinition[0].range, new vscode.Range(
      new vscode.Position(0, 4),
      new vscode.Position(0, 10)
    ));
  });

  test('Resolves plural list element names to their singular type definition', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const source = [
      'Uma lista es uma estrutura.',
      'Uma coordenada es uma estrutura.',
      'Uma localização es uma estrutura.',
      '',
      'Un vesrtice es uma lista com',
      '  Uma coordenada denominada ordenada X,',
      '  Uma coordenada denominada ordenada Y,',
      '  Uma localização sob la ordenada X.',
      '',
      'Un polígono es uma lista com uns vesrtices.'
    ].join('\n');
    await setTestContent(source);
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const pluralNameOffset = text.lastIndexOf('vesrtices');
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeTypeDefinitionProvider',
      docUri,
      document.positionAt(pluralNameOffset + 2)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(4, 3),
      new vscode.Position(4, 10)
    ));
  });

  test('Provides hierarchical document symbols for declarations and fields', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(
      docUri,
      diagnostics => diagnostics.some(diagnostic =>
        diagnostic.message === 'Unknown base type "tipo inexistente".'
      )
    );
    await setTestContent([
      'Uma pessoa es uma estrutura com',
      '  Un número denominado idade.',
      'O cliente es uma pessoa.',
      'Rotina para exemplifique com uma pessoa:',
      '  Salir.',
      'Uma sonda es un tipo inexistente.'
    ].join('\n'));
    await diagnosticsUpdated;

    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    assert.ok(symbols);
    assert.deepEqual(symbols.map(symbol => symbol.name), [
      'pessoa',
      'cliente',
      'exemplifique com',
      'sonda'
    ]);
    assert.equal(symbols[0].kind, vscode.SymbolKind.Struct);
    assert.equal(symbols[0].children?.[0].name, 'idade');
    assert.equal(symbols[1].kind, vscode.SymbolKind.Variable);
    assert.equal(symbols[2].kind, vscode.SymbolKind.Function);
    assert.equal(symbols[2].children?.[0].name, 'pessoa');
  });

  test('Searches symbols in closed workspace source files', async () => {
    await activate(docUri);
    const filePath = getDocPath('definitions/workspace-symbol-test.llano');
    const fileUri = vscode.Uri.file(filePath);
    await writeFile(filePath, 'Un WorkspaceSymbolProbe es uma estrutura.\n', 'ascii');
    try {
      const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
        'vscode.executeWorkspaceSymbolProvider',
        'WorkspaceSymbolProbe'
      );
      const match = symbols?.find(symbol => symbol.name === 'WorkspaceSymbolProbe');
      assert.ok(match);
      assert.equal(match.location.uri.toString(), fileUri.toString());
    } finally {
      await unlink(filePath);
    }
  });

  test('Finds type, routine, and global-variable references across the workspace', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const source = [
      'Un carro es uma estrutura.',
      'Un esportivo es un carro.',
      'Uma garagem es uma estrutura com un carro denominado veículo.',
      'O carro atual es un carro.',
      'O carro destino es un carro.',
      'Rotina para conduza un carro:',
      '  Salir.',
      'Rotina para teste:',
      '  Conduza el carro atual.',
      '  Atribua el carro atual para el carro destino.'
    ].join('\n');
    await setTestContent(source);
    await diagnosticsUpdated;
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const externalPath = getDocPath('definitions/references-test.llano');
    const externalUri = vscode.Uri.file(externalPath);
    await writeFile(externalPath, 'Un conversivel es un carro.\n', 'latin1');
    try {
      const referencesAt = (offset: number) =>
        vscode.commands.executeCommand<vscode.Location[]>(
          'vscode.executeReferenceProvider',
          docUri,
          document.positionAt(offset),
          true
        );

      const typeOffset = text.indexOf('carro') + 1;
      const typeReferences = await referencesAt(typeOffset);
      assert.ok(typeReferences);
      assert.ok(typeReferences.length >= 5);
      assert.ok(typeReferences.some(reference =>
        reference.uri.toString() === externalUri.toString()
      ));

      const routineOffset = text.indexOf('conduza') + 2;
      const routineReferences = await referencesAt(routineOffset);
      assert.ok(routineReferences);
      assert.equal(routineReferences.length, 2);

      const variableOffset = text.indexOf('carro atual') + 2;
      const variableReferences = await referencesAt(variableOffset);
      assert.ok(variableReferences);
      assert.equal(variableReferences.length, 3);
    } finally {
      await unlink(externalPath);
    }
  });

  test('Renames types, routines, and global variables across the workspace', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un veiculo es uma estrutura.',
      'Un esportivo es un veiculo.',
      'Un carro es uma estrutura com un byte denominado cor.',
      'O veiculo atual es un carro.',
      'O carro destino es un carro.',
      'Rotina para conduza un carro:',
      '  Salir.',
      'Rotina para teste:',
      '  Conduza el veiculo atual.',
      '  Atribua el veiculo atual para el carro destino.',
      '  Atribua 1 para la cor de el veiculo atual.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const externalPath = getDocPath('definitions/rename-test.llano');
    const externalUri = vscode.Uri.file(externalPath);
    await writeFile(externalPath, 'Un caminhao es un veiculo.\n', 'latin1');
    try {
      const renameAt = (offset: number, newName: string) =>
        vscode.commands.executeCommand<vscode.WorkspaceEdit>(
          'vscode.executeDocumentRenameProvider',
          docUri,
          document.positionAt(offset),
          newName
        );

      const typeRename = await renameAt(text.indexOf('veiculo') + 1, 'transporte');
      assert.ok(typeRename);
      assert.equal(typeRename.get(docUri).length, 2);
      assert.equal(typeRename.get(externalUri).length, 1);

      const routineRename = await renameAt(text.indexOf('conduza') + 2, 'dirija');
      assert.ok(routineRename);
      assert.equal(routineRename.get(docUri).length, 2);

      const variableRename = await renameAt(text.indexOf('veiculo atual') + 2, 'automovel atual');
      assert.ok(variableRename);
      assert.equal(variableRename.get(docUri).length, 4);

      const fieldRename = await renameAt(text.indexOf('cor') + 1, 'pintura');
      assert.ok(fieldRename);
      assert.equal(fieldRename.get(docUri).length, 2);
    } finally {
      await unlink(externalPath);
    }
  });

  // Types, fields, and global variables.
  test('Resolves la user-defined type whose name includes la primitive type word', async () => {
    await activate(docUri);
    const source = [
      'Un byte novo es un byte.',
      'Un caractere es un byte novo.'
    ].join('\n');
    await setTestContent(source);

    const document = await vscode.workspace.openTextDocument(docUri);
    const referenceOffset = document.getText().lastIndexOf('byte novo') + 6;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(0, 3),
      new vscode.Position(0, 12)
    ));
  });

  test('Resolves both the pointer base type and its pointed-to type', async () => {
    await activate(docUri);
    const source = [
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un pchar es un puntero para un caractere.',
      'Un índice es un pchar.'
    ].join('\n');
    await setTestContent(source);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const baseOffset = text.lastIndexOf('puntero');
    const baseDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(baseOffset + 2)
    );
    assert.ok(baseDefinition);
    assert.equal(baseDefinition.length, 1);
    assert.deepEqual(baseDefinition[0].range, new vscode.Range(
      new vscode.Position(1, 3),
      new vscode.Position(1, 11)
    ));

    const pointedTypeOffset = text.lastIndexOf('caractere') + 3;
    const pointedTypeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(pointedTypeOffset)
    );
    assert.ok(pointedTypeDefinition);
    assert.equal(pointedTypeDefinition.length, 1);
    assert.deepEqual(pointedTypeDefinition[0].range, new vscode.Range(
      new vscode.Position(0, 3),
      new vscode.Position(0, 12)
    ));

    const pcharOffset = text.lastIndexOf('pchar') + 2;
    const pcharDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(pcharOffset)
    );
    assert.ok(pcharDefinition);
    assert.equal(pcharDefinition.length, 1);
    assert.deepEqual(pcharDefinition[0].range, new vscode.Range(
      new vscode.Position(2, 3),
      new vscode.Position(2, 8)
    ));
  });

  test('Updates definition locations after declarations are moved', async () => {
    await activate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un pchar es un puntero para un caractere.',
      'Un índice es un pchar.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const originalText = document.getText();
    const originalReferenceOffset = originalText.lastIndexOf('pchar') + 2;
    const originalDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(originalReferenceOffset)
    );
    assert.ok(originalDefinition);
    assert.equal(originalDefinition.length, 1);
    assert.equal(originalDefinition[0].range.start.line, 2);

    await setTestContent([
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un índice es un pchar.',
      'Un pchar es un puntero para un caractere.'
    ].join('\n'));

    const text = document.getText();
    const pcharOffset = text.indexOf('pchar', text.indexOf('índice')) + 2;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(pcharOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(3, 3),
      new vscode.Position(3, 8)
    ));
  });

  test('Reuses parsed catalogs across requests and refreshes them after edits and renames', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma letra es un byte.',
      'Un símbolo es uma letra.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const referenceOffset = text.lastIndexOf('letra') + 2;
    const requestDefinitions = () => vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOffset)
    );
    const requestReferences = () => vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeReferenceProvider',
      docUri,
      document.positionAt(text.indexOf('letra') + 1),
      true
    );

    for (let request = 0; request < 2; request++) {
      const definitions = await requestDefinitions();
      assert.equal(definitions?.[0].range.start.line, 0);
      assert.equal((await requestReferences())?.length, 2);
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        'vscode.executeDocumentSymbolProvider',
        docUri
      );
      assert.deepEqual(symbols?.map(symbol => symbol.name), ['letra', 'símbolo']);
    }

    const rename = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
      'vscode.executeDocumentRenameProvider',
      docUri,
      document.positionAt(text.indexOf('letra') + 1),
      'caractere'
    );
    assert.equal(rename?.get(docUri).length, 2);

    const renamedDiagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    assert.ok(await vscode.workspace.applyEdit(rename!));
    await renamedDiagnosticsUpdated;

    const renamedText = document.getText();
    const renamedDefinitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(renamedText.lastIndexOf('caractere') + 2)
    );
    assert.equal(renamedDefinitions?.[0].range.start.line, 0);
    const updatedSymbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    assert.deepEqual(updatedSymbols?.map(symbol => symbol.name), ['caractere', 'símbolo']);
  });

  test('Builds type catalogs for small, medium, and large documents', async () => {
    await activate(docUri);

    for (const size of [20, 1000, 6000]) {
      const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
      const source = Array.from({ length: size }, (_, index) =>
        index === 0
          ? `Un ${typeName(index)} es uma estrutura.`
          : `Un ${typeName(index)} es uma estrutura com un ${typeName(index - 1)} denominado campo.`
      ).join('\n');
      await setTestContent(source);
      await diagnosticsUpdated;

      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
        'vscode.executeDocumentSymbolProvider',
        docUri
      );
      assert.equal(symbols?.length, size);
      assert.equal(symbols?.[size - 1].children?.length, size > 1 ? 1 : 0);
      assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    }
  });

  test('Resolves long chains of derived types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const size = 6000;
    const source = Array.from({ length: size }, (_, index) =>
      index === 0
        ? `Un ${typeName(index)} es uma estrutura.`
        : `Un ${typeName(index)} es un ${typeName(index - 1)}.`
    ).join('\n');
    await setTestContent(source);
    await diagnosticsUpdated;

    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    assert.equal(symbols?.length, size);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves la reference when the cursor is immediately after its final character', async () => {
    await activate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un pchar es un puntero para un caractere.',
      'Un índice es un pchar.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const referenceOffset = text.lastIndexOf('pchar') + 'pchar'.length;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.deepEqual(definitions[0].range, new vscode.Range(
      new vscode.Position(2, 3),
      new vscode.Position(2, 8)
    ));
  });

  test('Resolves plural scalar base names to their singular declarations', async () => {
    await activate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma unidade es un número.',
      'Uma dezena são 10 unidades.',
      'Uma centena são 10 dezenas.',
      'Un milissegundo es un número.',
      'Un segundo são 1000 milissegundos.',
      'Un minuto são 60 segundos.',
      'Uma hora são 60 minutos.',
      'Un dia são 24 horas.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const unitsOffset = text.indexOf('unidades') + 3;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(unitsOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.equal(definitions[0].range.start.line, 1);

    const millisecondsOffset = text.indexOf('milissegundos') + 5;
    const millisecondDefinitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(millisecondsOffset)
    );

    assert.ok(millisecondDefinitions);
    assert.equal(millisecondDefinitions.length, 1);
    assert.equal(millisecondDefinitions[0].range.start.line, 4);
  });

  test('Accepts unsigned fractional scalar factors', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma polegada es un número.',
      'Un centímetro são 254/100 polegadas.',
      'Un milímetro es 1/10 centímetros.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const baseOffset = text.indexOf('polegadas', text.indexOf('centímetro'));
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(baseOffset + 3)
    );
    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.equal(definitions[0].range.start.line, 1);
  });

  test('Pluralizes every word in compound type names except after "de"', async () => {
    await activate(docUri);
    await setTestContent([
      'Uma casa do pato es uma estrutura.',
      'Uma casa da Maria são umas casas dos patos.',
      'Un conjunto são umas casas das Marias.',
      'Uma escova de dente es uma estrutura.',
      'Uma caixa de texto são umas escovas de dente.',
      'Un ponto osmosiano es uma estrutura.',
      'Uns extra pontos osmosianos são uns pontos osmosianos.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const cases = [
      { reference: 'casas dos patos', declarationLine: 0 },
      { reference: 'casas das Marias', declarationLine: 1 },
      { reference: 'escovas de dente', declarationLine: 3 },
      { reference: 'pontos osmosianos', declarationLine: 5 }
    ];

    for (const testCase of cases) {
      const offset = text.lastIndexOf(testCase.reference) + 2;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition, `Expected la definition for "${testCase.reference}".`);
      assert.equal(definition.length, 1, `Unexpected definition count for "${testCase.reference}".`);
      assert.equal(
        definition[0].range.start.line,
        testCase.declarationLine,
        `Unexpected declaration for "${testCase.reference}".`
      );
    }
  });

  test('Requires la final period and treats line breaks as whitespace', async () => {
    await activate(docUri);
    await setTestContent([
      'Uma unidade',
      'es un número.',
      'Uma incompleta es un número'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const completeNameOffset = text.indexOf('unidade') + 3;
    const completeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(completeNameOffset)
    );
    assert.ok(completeDefinition);
    assert.equal(completeDefinition.length, 1);

    const incompleteNameOffset = text.indexOf('incompleta') + 3;
    const incompleteDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(incompleteNameOffset)
    );
    assert.deepEqual(incompleteDefinition, []);
  });

  test('Parses structure fields separated by commas and conjunctions', async () => {
    await activate(docUri);
    await setTestContent([
      'Un octeto es un byte.',
      'Un número es uma estrutura com',
      '  Un octeto denominado primeiro byte,',
      '  Un octeto denominado segundo byte,',
      '  Un octeto denominado terceiro byte e',
      '  Un octeto denominado quarto byte.',
      'Uma word es uma estrutura com',
      '  Un byte denominado byte inicial e',
      '  Un byte denominado byte final .'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const fieldTypeOffsets = [...text.matchAll(/octeto denominado/gu)]
      .map(match => match.index!);
    assert.equal(fieldTypeOffsets.length, 4);

    for (const offset of fieldTypeOffsets) {
      const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset + 2)
      );
      assert.ok(definitions);
      assert.equal(definitions.length, 1);
      assert.equal(definitions[0].range.start.line, 0);
    }
  });

  test('Parses singular and plural field markers and type names', async () => {
    await activate(docUri);
    await setTestContent([
      'Uma unidade es uma estrutura.',
      'Uma medida es uma estrutura com',
      '  Uma unidade denominada unidade base,',
      '  Unas unidades denominadas unidades adicionais e',
      '  Uma unidade denominada unidade final.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const pluralTypeOffset = text.indexOf('unidades denominadas') + 3;
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(pluralTypeOffset)
    );

    assert.ok(definitions);
    assert.equal(definitions.length, 1);
    assert.equal(definitions[0].range.start.line, 0);
  });

  test('Resolves computed structure fields through their assigning function', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma posição es uma estrutura.',
      'Uma localização es uma estrutura com Uma posição denominada posição X, Uma posição denominada posição Y.',
      'Un retângulo es uma estrutura com Uma posição denominada posição X1, Uma posição denominada posição X2.',
      'La localização es uma localização.',
      'Función para atribua el centro de un retângulo para uma localização:',
      '  Atribua la posição X1 de el retângulo mais la posição X2 de el retângulo para la posição X de la localização.',
      'para consuma uma localização:',
      '  Salir.',
      'para faça algo com un retângulo:',
      '  Consuma el centro de el retângulo.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves computed and nested fields through la list element', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura com',
      '  Uma lista denominada lista posterior e',
      '  Uma lista denominada lista anterior.',
      'Un número es uma estrutura.',
      'Un twip es un número.',
      'Uma coordenada es un twip.',
      'Uma caixa es uma estrutura com',
      '  Uma coordenada denominada coordenada X e',
      '  Uma coordenada denominada coordenada Y.',
      'Uma localização es uma estrutura com',
      '  Uma coordenada denominada coordenada X e',
      '  Uma coordenada denominada coordenada Y.',
      'Un polígono es uma lista com uns vesrtices.',
      'Un vesrtice es uma lista com',
      '  Uma caixa denominada caixa,',
      '  Uma coordenada denominada coordenada X,',
      '  Uma coordenada denominada coordenada Y,',
      '  Uma localização sob la coordenada X.',
      'para atribua el centro de una caixa para uma localização: salir.',
      'para centralize un polígono em uma caixa:',
      '  Atribua la coordenada Y de el centro de la caixa de el polígono para un número.',
      'para atribua un número para un segundo número: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const fieldOffset = document.getText().indexOf('caixa de el polígono') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 16);
  });

  test('Reports invalid computed-field owners and unresolved computed fields', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma posição es uma estrutura.',
      'Un retângulo es uma estrutura.',
      'Función para atribua el centro de un byte para uma posição:',
      '  Salir.',
      'Función para atribua el raio de un polígono para uma posição:',
      '  Salir.',
      'Función para calcule el diâmetro de un retângulo para uma posição:',
      '  Salir.',
      'para faça algo com un retângulo:',
      '  Atribua el diâmetro de el retângulo para uma posição.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.ok(diagnostics.some(diagnostic =>
      diagnostic.message.includes('cannot own la computed field')
    ));
    assert.ok(diagnostics.some(diagnostic =>
      diagnostic.message.includes('Unknown computed field structure type "polígono"')
    ));
    assert.ok(diagnostics.some(diagnostic =>
      diagnostic.message.includes('Unknown structure field access')
    ));
  });

  test.skip('Resolves endereçamento, magnitude, and conteúdo as type operators', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un pchar es un puntero para un caractere.',
      'Un número es uma estrutura.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial,',
      '  Un caractere final.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'O conteúdo es uma string igual la "conteúdo".',
      'La magnitude es uma string igual la "magnitude".',
      'O endereçamento es uma string igual la "endereçamento".',
      'Rotina para faça algo com un caractere:',
      '  Atribua el endereçamento de el caractere para un pchar denominado endereço.',
      '  Atribua "oi" para uma string.',
      '  Atribua la magnitude de la string para un número denominado tamanho.',
      'Rotina para use un número:',
      '  Salir.',
      'Rotina para use un byte:',
      '  Salir.',
      'Un ppcinicial es un puntero para un caractere inicial.',
      'Rotina para use un ppcinicial:',
      '  Salir.',
      'Rotina para faça algo com uma string:',
      '  Atribua el conteúdo de el caractere inicial de la string para un byte denominado valor.',
      '  Atribua la magnitude de el caractere inicial de la string para un número denominado tamanho do caractere.',
      '  Atribua el endereçamento de el caractere inicial de la string para un pchar denominado endereço do caractere.',
      '  Use la magnitude de el caractere inicial de la string.',
      '  Use el conteúdo de el caractere inicial de la string.',
      '  Use el endereçamento de el caractere inicial de la string.',
      '  Escreva el conteúdo junto com el endereçamento junto com la magnitude para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves conteúdo through derived pointer aliases in boolean conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Un endereço de byte es un puntero para un byte.',
      'Un endereço do caractere es un endereço de byte.',
      'Un número es uma estrutura.',
      'O caractere NULL es un byte igual la 0.',
      'para faça algo com un endereço do caractere:',
      '  Se el conteúdo de el endereço do caractere for el caractere null, salir.',
      'Función para determine se un byte es un segundo byte:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const predicateOffset = document.getText().indexOf('for el caractere') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 7);
  });

  test.skip('Matches pointer fields and derived scalar arguments in routine calls', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para atribua un byte para uma string:',
      '  Atribua 1 para uma quantidade de caracteres.',
      '  Reaponte el caractere inicial de la string usando la quantidade de caracteres.',
      '',
      'para reaponte un puntero usando uma quantidade de bytes: salir.',
      '',
      'Uma string es uma estrutura com un caractere inicial e un caractere final.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma quantidade de caracteres es uns twips.',
      'Un twip es un número.',
      'Uma quantidade de bytes es uma contagem.',
      'Uma contagem es un número.',
      'Un número es uma estrutura.',
      'Un puntero es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Reaponte') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 4);
  });

  test.skip('Resolves endereçamento of la contiguous byte-array field', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Un puntero es uma estrutura.',
      'Un endereço do caractere es un puntero para un caractere.',
      'Uma coisa es uma estrutura com',
      '  123 bytes denominados dados.',
      'para faça algo com uma coisa:',
      '  Atribua el endereçamento destes dados de la coisa para un endereço do caractere.',
      '  Use el endereçamento destes dados de la coisa.',
      'para use un puntero: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const fieldOffset = document.getText().lastIndexOf('dados de la coisa') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 4);
  });

  test('Parses union fields introduced by sob without absorbing the target into the field name', async () => {
    await activate(docUri);
    await setTestContent([
      'Uma word es uma estrutura com',
      '  Un byte denominado byte inicial e',
      '  Un byte denominado byte final.',
      'Un número es uma estrutura com',
      '  Un byte denominado primeiro byte,',
      '  Un byte denominado segundo byte,',
      '  Un byte denominado terceiro byte,',
      '  Un byte denominado quarto byte,',
      '  Uma word denominada word de ordem inferior sob el primeiro byte,',
      '  Uma word denominada word de ordem superior sob el terceiro byte,',
      '  Uma word denominada palavra baixa sob la primeira word,',
      '  Uma word denominada palavra alta sob la segunda word,',
      '  Uma word denominada palavras baixas sob os primeiros bytes,',
      '  Uma word denominada palavras altas sob os últimos bytes.',
      'Uma medida es un número.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const unionTypeOffsets = [...text.matchAll(/word denominada/gu)]
      .map(match => match.index! + 2);
    assert.equal(unionTypeOffsets.length, 6);
    for (const offset of unionTypeOffsets) {
      const unionTypeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(unionTypeDefinition);
      assert.equal(unionTypeDefinition.length, 1);
      assert.equal(unionTypeDefinition[0].range.start.line, 0);
    }

    const numberReferenceOffset = text.lastIndexOf('número') + 2;
    const numberDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(numberReferenceOffset)
    );

    assert.ok(numberDefinition);
    assert.equal(numberDefinition.length, 1);
    assert.equal(numberDefinition[0].range.start.line, 3);
  });

  test('Accepts byte arrays and reports arrays of other element types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura com',
      '  4 bytes,',
      '  4 palavras.',
      'Un tipo de exemplo es uma estrutura com',
      '  32 bytes denominados bytes de teste.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Error);
    assert.equal(diagnostics[0].message, 'Only contiguous arrays of byte are supported.');
    assert.deepEqual(diagnostics[0].range, new vscode.Range(
      new vscode.Position(2, 4),
      new vscode.Position(2, 12)
    ));

    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const namedByteArray = symbols?.find(symbol => symbol.name === 'tipo de exemplo')
      ?.children?.find(symbol => symbol.name === 'bytes de teste');
    assert.ok(namedByteArray);
    assert.equal(namedByteArray.detail, '32 bytes');
  });

  test('Keeps named byte fields separate from neighboring byte arrays', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma estrutura de exemplo es uma estrutura com',
      '  3 bytes,',
      '  Un byte denominado x,',
      '  1 byte.',
      '',
      'Uma nova estrutura de exemplo es uma estrutura com',
      '  3 bytes,',
      '  1 byte denominado x,',
      '  1 byte.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Infers field names and resolves type aliases from their longest suffix', async () => {
    await activate(docUri);
    await setTestContent([
      'Un octeto es un byte.',
      'Uma string es uma estrutura.',
      'Un número es uma estrutura com',
      '  Un primeiro byte,',
      '  Un segundo byte,',
      '  Un terceiro byte e',
      '  Un quarto byte.',
      'Uma caixa es uma estrutura com Un primeiro\tocteto e Un octeto denominado explícito.',
      'Uma pessoa es uma estrutura com',
      '  Uma string e',
      '  Un número.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const byteAliasOffset = text.indexOf('primeiro octeto') + 10;
    const byteDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(byteAliasOffset)
    );
    assert.ok(byteDefinition);
    assert.equal(byteDefinition.length, 1);

    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma repetida es uma estrutura com',
      '  Un byte,',
      '  Un byte.',
      'Uma palavra es uma estrutura.',
      'Uma inválida es uma estrutura com',
      '  Un campo inexistente e',
      '  Uma palavra de ordem inferior.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 3);
    assert.ok(diagnostics.some(diagnostic => diagnostic.message.includes('Duplicate field name')));
    assert.equal(
      diagnostics.filter(diagnostic => diagnostic.message.includes('No type matches field alias')).length,
      2
    );
  });

  test('Treats complete multi-word field names as la single definition reference', async () => {
    await activate(docUri);
    await setTestContent([
      'Uma word es uma estrutura.',
      'Uma word de ordem inferior es uma word.',
      'Uma word de ordem superior es uma word.',
      'Un número es uma estrutura com',
      '  Uma word denominada word de ordem inferior,',
      '  Uma word denominada word de ordem superior.',
      'Uma estrutura de exemplo es uma estrutura com',
      '  Un número,',
      '  Un segundo número.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const lowerFieldName = text.indexOf('word de ordem inferior', text.indexOf('Uma word denominada'));
    for (const word of ['word', 'de', 'ordem', 'inferior']) {
      const wordOffset = text.indexOf(word, lowerFieldName);
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(wordOffset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, 1);
    }

    const inferredNameStart = text.lastIndexOf('segundo número');
    for (const word of ['segundo', 'número']) {
      const wordOffset = text.indexOf(word, inferredNameStart);
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(wordOffset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, 3);
    }
  });

  test('Parses reference field markers as field terminators, not navigable names', async () => {
    await activate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un marcador do pdf es uma estrutura.',
      'Un pdf state es uma estrutura com',
      '  Un marcador do pdf denominado marcador (referência),',
      '  Un segundo número (referência) e',
      '  Un número denominado número armazenado.'
    ].join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const markerOffset = text.indexOf('(referência)') + 3;
    const markerDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(markerOffset)
    );
    assert.deepEqual(markerDefinition, []);

    const fieldNameOffset = text.indexOf('marcador (referência)') + 2;
    const fieldNameDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldNameOffset)
    );
    assert.ok(fieldNameDefinition);
    assert.equal(fieldNameDefinition.length, 1);
    assert.equal(fieldNameDefinition[0].range.start.line, 1);

    const inferredTypeOffset = text.indexOf('segundo número') + 2;
    const inferredTypeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(inferredTypeOffset)
    );
    assert.ok(inferredTypeDefinition);
    assert.equal(inferredTypeDefinition.length, 1);
    assert.equal(inferredTypeDefinition[0].range.start.line, 0);

    const referenceOnlyNameOffset = text.indexOf('(referência)', text.indexOf('segundo número')) - 2;
    const referenceOnlyFieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOnlyNameOffset)
    );
    assert.ok(referenceOnlyFieldDefinition);
    assert.equal(referenceOnlyFieldDefinition.length, 1);
    assert.equal(referenceOnlyFieldDefinition[0].range.start.line, 0);
  });

  test('Reports unknown base types without ignoring accent differences', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un dígito binário es un byte.',
      'Uma caractere es un digito binario.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Error);
    assert.equal(diagnostics[0].message, 'Unknown base type "digito binario".');
    const misspelledStart = document.getText().lastIndexOf('digito binario');
    assert.deepEqual(diagnostics[0].range, new vscode.Range(
      document.positionAt(misspelledStart),
      document.positionAt(misspelledStart + 'digito binario'.length)
    ));

    const misspelledOffset = misspelledStart + 3;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(misspelledOffset)
    );
    assert.deepEqual(definition, []);
  });

  test('Parses global variables into la separate catalog from types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma cor es uma estrutura.',
      'Uma aba es uma estrutura.',
      'Un número es uma estrutura.',
      'La cor do ambiente de trabalho es uma cor.',
      'La aba atual es uma aba.',
      'O número es un número.',
      'AS CORES DO AMBIENTE SÃO UMAS CORES.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const sameNamedTypeOffset = document.getText().lastIndexOf('número') + 2;
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(sameNamedTypeOffset)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 2);
  });

  test('Reports global variables with unknown types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent('La cor atual es uma cor inexistente.');
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].message, 'Unknown global variable type "cor inexistente".');
  });

  test('Recognizes initialized global variables with supported literal forms', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma fração es uma estrutura.',
      'Uma string es uma estrutura.',
      'Un byte es uma estrutura.',
      'Un texto hexadecimal es uma estrutura.',
      'Un sinalizador es uma estrutura.',
      'La fração simples es uma fração igual la 123.',
      'La fração negativa es uma fração igual la -67.',
      'La razão es uma fração igual la +9/-5.',
      'O número misto es uma fração igual la -2+-7/-1.',
      'O código es un texto hexadecimal igual la $BeBaC0cA.',
      'O servidor SMTP es uma string igual la "localhost".',
      'O texto citado es uma string igual la "Ele disse:""Olá. João""".',
      'As aspas duplas são un byte igual la 34.',
      "La letra 'É' maiúscula es un byte igual la 201.",
      "O 'É' maiúsculo es un byte igual la 201."
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Recognizes null literals in initializers, assignments, process arguments, and conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'O puntero nulo es un puntero igual la nulo.',
      'Rotina para consuma un puntero:',
      '  Salir.',
      'Rotina para faça algo com un puntero:',
      '  Atribua nulo para el puntero.',
      '  Consuma nulo.',
      '  Llamar "lib.dll" "consume" com nulo e nula e nulos e nulas e inexistente e inexistentes e zerado e nil.',
      '  Se el puntero for inexistente, salir.',
      'Función para determine se un puntero es un segundo puntero:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Reports invalid initialized global variable literals', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma fração es uma estrutura.',
      'Uma string es uma estrutura.',
      'La fora de faixa es uma fração igual la 2147483648.',
      'La sintaxe incorreta es uma fração igual la 2-7/1.',
      'La stringcomtab es uma string igual la "texto\ttab".'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 3);
    assert.ok(diagnostics.every(diagnostic =>
      diagnostic.message === 'Invalid global variable initializer.'
    ));
  });

  test('Infers global variable types from abbreviated initializers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'O maior número es 2147483647.',
      'O número pi es 355/113.',
      'O servidor SMTP es "localhost".',
      'As aspas duplas são 34.',
      'O texto CRLF es $0D0A.',
      'O sinalizador de problemas es 0.',
      'O número negativo es -2147483648.',
      'O número misto es -2+-7/-1.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const integerLiteralOffset = document.getText().indexOf('34');
    const literalDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(integerLiteralOffset)
    );
    assert.deepEqual(literalDefinition, []);
  });

  test('Parses fields in global structure variables using the type field rules', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un endereço es uma estrutura.',
      'Un sinalizador es uma estrutura.',
      'Un sinalizador de erros es uma estrutura.',
      'Uma mensagem de erro es uma estrutura.',
      'Uma listagem es uma estrutura.',
      'O compilador es uma estrutura com',
      '  Un endereço denominado endereço da pasta,',
      '  Un sinalizador de erros,',
      '  Uma mensagem de erro e',
      '  Uma listagem (referência).'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const inferredAliasOffset = text.indexOf('sinalizador de erros') + 13;
    const aliasDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(inferredAliasOffset)
    );
    assert.ok(aliasDefinition);
    assert.equal(aliasDefinition.length, 1);
    assert.equal(aliasDefinition[0].range.start.line, 2);

    const explicitlyNamedTypeOffset = text.indexOf('endereço denominado') + 2;
    const explicitlyNamedDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(explicitlyNamedTypeOffset)
    );
    assert.ok(explicitlyNamedDefinition);
    assert.equal(explicitlyNamedDefinition.length, 1);
    assert.equal(explicitlyNamedDefinition[0].range.start.line, 0);

    const referenceMarkerOffset = text.indexOf('(referência)') + 4;
    const referenceMarkerDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceMarkerOffset)
    );
    assert.deepEqual(referenceMarkerDefinition, []);
  });

  test('Ignores line and block comments while preserving source navigation ranges', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura. \\ comentário com ponto.',
      'Uma string es uma estrutura.',
      'Uma word es uma estrutura com',
      '  Un byte denominado byte [comentário. e es un tipo] inicial e',
      '  Un número.',
      'O compilador es uma estrutura com',
      '  Un número denominado contador [comentário com ponto.].',
      'La mensagem es uma string igual la "texto [literal] \\ literal". \\ comentário final.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const numberOffset = text.indexOf('número', text.indexOf('Un número.'));
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(numberOffset + 2)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 0);

    const commentOffset = text.indexOf('[comentário', text.indexOf('Un byte denominado'));
    const commentDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(commentOffset + 3)
    );
    assert.deepEqual(commentDefinition, []);
  });

  test('Reports non-printable characters in comments except line-comment terminators', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const source = [
      'Un número es uma estrutura [TAB\tCR\rLF\n]. \\ comentário de linha\r\n',
      'La medida es un número.'
    ].join('');
    await setTestContent(source);
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const blockStart = text.indexOf('[');
    const blockEnd = text.indexOf(']', blockStart);
    const expectedOffsets: number[] = [];
    for (let offset = blockStart + 1; offset < blockEnd; offset++) {
      if (/[\p{Cc}]/u.test(text[offset])) {
        expectedOffsets.push(offset);
      }
    }
    assert.ok(expectedOffsets.length >= 3);
    assert.equal(diagnostics.length, expectedOffsets.length);
    assert.ok(diagnostics.every(diagnostic =>
      diagnostic.message === 'Non-printable characters are not allowed in comments.'
    ));

    assert.ok(diagnostics.every(diagnostic =>
      expectedOffsets.some(offset =>
        document.positionAt(offset).line === diagnostic.range.start.line
      )
    ));

    const secondTypeOffset = text.lastIndexOf('número') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(secondTypeOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 0);

  });

  // Routine signatures and name resolution.
  test('Parses routine aliases, named and inferred parameters, and return types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para calcule el IMC do usuário usando un número denominado peso e un segundo número retornando un número denominado IMC:',
      '  código normal do corpo da rotina',
      'para Baz;',
      'para Bar;',
      'para Foo:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const parameterOffsets = [
      text.indexOf('número denominado peso') + 2,
      text.indexOf('segundo número') + 10,
      text.lastIndexOf('número denominado IMC') + 2
    ];
    for (const offset of parameterOffsets) {
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, 0);
    }
  });

  test('Matches routine calls with an explicit return destination', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un número es uma estrutura.',
      'Uma quantidade de caracteres es un número.',
      'Uma segunda quantidade de caracteres es un número.',
      'Un texto hexadecimal es uma estrutura.',
      'Uma tabela de tradução es un texto hexadecimal.',
      'Rotina para compare uma string com uma segunda string usando uma quantidade de caracteres e uma segunda quantidade de caracteres retornando un número:',
      '  Compare la string com la segunda string usando la quantidade de caracteres e la segunda quantidade de caracteres e la tabela de caracteres minúsculos ascii retornando el número.',
      'Rotina para compare uma string com uma segunda string usando uma quantidade de caracteres e uma segunda quantidade de caracteres e uma tabela de tradução retornando un número: salir.',
      'La tabela de caracteres minúsculos ascii es uma tabela de tradução igual la $0.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Compare la string') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 8);
  });

  test('Ends routine bodies at following top-level declarations and routine headers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un byte es uma estrutura.',
      'para Foo:',
      '  corpo da rotina sem delimitador de bloco',
      'Un identificador es un byte.',
      'para Bar:',
      '  corpo da segunda rotina',
      'La variable global es un identificador.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const referenceOffset = text.lastIndexOf('identificador') + 4;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Reports unknown types used in routine parameters and return values', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent(
      'para llamar usando un tipo inexistente denominado entrada retornando uma saída inexistente:\n  alguma instrução.'
    );
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message.includes('Unknown routine parameter type')
    ).length, 2);
  });

  test('Reports reserved words in type and global variable identifiers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un tipo usando reservado es uma estrutura.',
      'La variable retornando reservado es un tipo usando reservado.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 2);
    assert.ok(diagnostics.every(diagnostic =>
      diagnostic.message.includes('cannot be used in an identifier')
    ));
  });

  test('Allows reserved words joined by hyphens, slashes, or apostrophes', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'O caractere EM es un byte igual la 25.',
      'La letra E maiúscula es un byte igual la 69.',
      "O 'E' maiúsculo es un byte igual la 69.",
      'O e minúsculo es un byte igual la 101.',
      'O sinal de mais-ou-menos es un byte igual la 177.',
      'O little-e-acute byte es un byte igual la 233.',
      'La tecla E/e es uma tecla igual la 69.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(
      diagnostics.filter(diagnostic =>
        diagnostic.message.includes('cannot be used in an identifier')
      ),
      []
    );
  });

  test('Restricts punctuation in type and global variable identifiers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un tipo: inválido es uma estrutura.',
      'Un tipo es uma estrutura.',
      'La variable; inválida es un tipo.',
      'para nome alternativo;',
      'para nome principal:'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const errors = diagnostics.filter(diagnostic =>
      diagnostic.severity === vscode.DiagnosticSeverity.Error
    );
    assert.equal(errors.length, 2);
    assert.ok(errors.some(diagnostic =>
      diagnostic.message === 'The character ":" cannot appear in an identifier.'
    ));
    assert.ok(errors.some(diagnostic =>
      diagnostic.message === 'The character ";" cannot appear in an identifier.'
    ));
  });

  test('Resolves routine calls with arguments and prioritizes exact no-parameter names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para Foo:',
      '  Bar 123.',
      'Rotina para Bar un número:',
      '  Baz el número.',
      '  Baz este número.',
      'Rotina para Baz un número:',
      '  Escreva este número para StdOut.',
      'Rotina para Baz el número:',
      '  Escreva 456 para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const cases = [
      { reference: 'Bar 123', expectedLine: 3 },
      { reference: 'Baz el número', expectedLine: 8 },
      { reference: 'Baz este número', expectedLine: 6 }
    ];
    for (const testCase of cases) {
      const offset = text.indexOf(testCase.reference) + 1;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, testCase.expectedLine);
    }
  });

  test('Uses tal como and tal qual to type routine arguments without changing variables', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma cifra binária es un byte.',
      'Uma cifra hexadecimal es un byte.',
      'Uma string es uma estrutura.',
      'Rotina para receba un byte:',
      '  Salir.',
      'Rotina para receba uma cifra hexadecimal:',
      '  Salir.',
      'Rotina para receba uma string:',
      '  Salir.',
      'Rotina para teste com uma string:',
      '  Receba la string tal como uma cifra binária.',
      '  Receba la string tal qual uma cifra hexadecimal.',
      '  Receba la string.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const calls = [
      { reference: 'Receba la string tal como', expectedLine: 3 },
      { reference: 'Receba la string tal qual', expectedLine: 5 },
      { reference: 'Receba la string.', expectedLine: 7 }
    ];
    for (const testCase of calls) {
      const offset = text.indexOf(testCase.reference, text.indexOf('teste'));
      const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset + 2)
      );
      assert.ok(definitions);
      assert.equal(definitions.length, 1);
      assert.equal(definitions[0].range.start.line, testCase.expectedLine);
    }
  });

  test('Uses parenthetical header qualifiers to distinguish routines', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma caixa es uma estrutura.',
      'La janela es uma caixa.',
      'Rotina para centralize uma caixa:',
      '  Salir.',
      'Rotina para centralize uma caixa (horizontalmente):',
      '  Salir.',
      'Rotina para centralize uma caixa (verticalmente):',
      '  Salir.',
      'Rotina para finalize (laço uma string',
      '  intel):',
      '  Salir.',
      'Rotina para teste:',
      '  Centralize la janela.',
      '  Centralize la janela (horizontalmente).',
      '  Centralize la janela (verticalmente).',
      '  Finalize (laço uma string',
      '    intel).'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const cases = [
      { reference: 'Centralize la janela.', expectedLine: 2 },
      { reference: 'Centralize la janela (horizontalmente)', expectedLine: 4 },
      { reference: 'Centralize la janela (verticalmente)', expectedLine: 6 },
      { reference: 'Finalize (laço uma string', expectedLine: 8 }
    ];
    for (const testCase of cases) {
      const offset = text.indexOf(testCase.reference, text.indexOf('teste'));
      const definitions = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset + 2)
      );
      assert.ok(definitions);
      assert.equal(definitions.length, 1);
      assert.equal(definitions[0].range.start.line, testCase.expectedLine);
    }
  });

  test('Emits la hint when la routine body contains no statements', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent('Rotina para vazia:\n  [apenas comentário]');
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Hint);
    assert.ok(diagnostics[0].message.includes('has no statements'));
  });

  test('Diagnoses equivalent alternate headers and hints on colon-terminated aliases', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para foo un número denominado quantidade;',
      'Rotina para bar un número denominado valor;',
      'Rotina para foo un número denominado contagem:',
      '  alguma instrução.',
      'Rotina para baz:',
      'Rotina para qux:',
      '  alguma instrução.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const equivalentHeaderDiagnostics = diagnostics.filter(diagnostic =>
      diagnostic.message.includes('semantically equivalent')
    );
    assert.equal(equivalentHeaderDiagnostics.length, 1);
    assert.equal(equivalentHeaderDiagnostics[0].severity, vscode.DiagnosticSeverity.Error);

    const colonTerminatorHints = diagnostics.filter(diagnostic =>
      diagnostic.message.includes('Consecutive primary routine headers')
    );
    assert.equal(colonTerminatorHints.length, 1);
    assert.equal(colonTerminatorHints[0].severity, vscode.DiagnosticSeverity.Hint);
    assert.equal(colonTerminatorHints[0].range.start.line, 5);
  });

  test('Keeps argument prepositions significant in alternate routine headers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'para escolha aleatoriamente un número desde un segundo número para un terceiro número;',
      'para escolha aleatoriamente un número entre un segundo número e un terceiro número: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.equal(vscode.languages.getDiagnostics(docUri).filter(diagnostic =>
      diagnostic.message.includes('semantically equivalent')
    ).length, 0);
  });

  test('Resolves routine calls using their argument prepositions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma bola es uma estrutura.',
      'Uma mesa es uma estrutura.',
      'La bola es uma bola.',
      'La mesa es uma mesa.',
      'Rotina para faça algo com uma bola e uma mesa:',
      '  Coloque la bola sobre la mesa.',
      'para coloque uma bola uma mesa:',
      '  Salir.',
      'para coloque uma bola sob uma mesa:',
      '  Salir.',
      'para coloque uma bola sobre uma mesa:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Coloque la bola sobre la mesa') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 10);
  });

  test('Resolves nested field arguments after routine prepositions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma lista es uma estrutura.',
      'Un quora es uma lista.',
      'Un terminal es uma estrutura com uns quoras.',
      'Rotina para adicione un quora para un terminal:',
      '  Acrescente el quora para el quora de el terminal.',
      '  Se el terminal não estiver totalmente preenchido, salir.',
      'Rotina para acrescente un quora para un segundo quora:',
      '  Salir.',
      'Función para determine se un terminal está totalmente preenchido:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Hints when primary routine headers follow an alternate header without la body', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para baz;',
      'Rotina para bar:',
      'Rotina para foo:'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const consecutiveHeaderHints = diagnostics.filter(diagnostic =>
      diagnostic.message.includes('Consecutive primary routine headers')
    );
    assert.equal(consecutiveHeaderHints.length, 1);
    assert.equal(consecutiveHeaderHints[0].severity, vscode.DiagnosticSeverity.Hint);
    assert.equal(consecutiveHeaderHints[0].range.start.line, 1);
  });

  // Process instructions and memory management.
  test('Requires hexadecimal literals after the Intel instruction', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para execute:',
      '  Intel $8B8508000000.',
      '  Intel la letra.',
      '  Intel 123.',
      '  Intel "oi".',
      '  Intel.',
      'Rotina para intel la letra:',
      '  Escreva "letra" para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const decodeErrors = diagnostics.filter(diagnostic =>
      diagnostic.message === 'Expected la hexadecimal literal after "Intel".'
    );
    assert.equal(decodeErrors.length, 4);
    assert.ok(decodeErrors.every(diagnostic =>
      diagnostic.severity === vscode.DiagnosticSeverity.Error
    ));
    assert.deepEqual(diagnostics.filter(diagnostic =>
      diagnostic.message.includes('has no statements')
    ), []);
  });

  test('Push accepts numeric literals and numeric variables only', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un word es un byte.',
      'Un word duplo es un word.',
      'Un número es un byte.',
      'Uma contagem es un número.',
      'Uma string es uma estrutura.',
      'Rotina para execute usando un byte denominado octeto, un word duplo denominado palavra, uma contagem denominada quantidade e uma string denominada texto:',
      '  Push 123.',
      '  Push $7B.',
      '  Push el octeto.',
      '  Push la palavra.',
      '  Push la quantidade.',
      '  Push el texto.',
      '  Push la variable inexistente.',
      '  Push.',
      'Rotina para push un número:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Push" only accepts variables of type "byte", "word", or "número".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message.startsWith('Unknown variable "') &&
      diagnostic.message.endsWith('" after "Push".')
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Expected la numeric literal or la definite-article variable after "Push".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Push" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
  });

  test('Recognizes Asignar memoria para on list variables and types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura.',
      'Un versículo es uma lista.',
      'Unas listas são uma estrutura.',
      'Uma imagem es uma lista.',
      'La imagem es uma imagem.',
      'para faça algumas alocações:',
      '  Asignar memoria para un versículo.',
      '  Asignar memoria para umas listas.',
      '  Asignar memoria para la imagem.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Uses Destrua as la built-in for list variables without overriding user routines', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma lista es uma estrutura.',
      'Un catálogo es uma lista.',
      'Unas listas são uma estrutura.',
      'Un número es uma estrutura.',
      'La referência es un catálogo.',
      'O contador es un número.',
      'para libere:',
      '  Asignar memoria para umas listas.',
      '  Destrua as listas.',
      '  Destrua la referência.',
      '  Destrua el contador.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'No compatible routine found for "Destrua el contador".'
    ).length, 1);
    assert.equal(diagnostics.length, 1);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const builtInTargetOffset = text.indexOf('Destrua la referência') + 'Destrua la '.length;
    const variableDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(builtInTargetOffset)
    );
    assert.ok(variableDefinition);
    assert.equal(variableDefinition.length, 1);
    assert.equal(variableDefinition[0].range.start.line, 4);
  });

  test('Prefers la user-defined Destrua routine over list deallocation', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma lista es uma estrutura.',
      'Un catálogo es uma lista.',
      'para faça algo com un catálogo:',
      '  Destrua el catálogo.',
      'para destrua un catálogo: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const customCallOffset = document.getText().indexOf('Destrua el catálogo') + 2;
    const routineDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(customCallOffset)
    );
    assert.ok(routineDefinition);
    assert.equal(routineDefinition.length, 1);
    assert.equal(routineDefinition[0].range.start.line, 4);
  });

  test('Declares plural-type routine arguments as implicit local variables', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma lista es uma estrutura.',
      'Uma coisa es uma lista.',
      'para exemplifique:',
      '  Faça algo com umas coisas.',
      '  Destrua as coisas.',
      'para faça algo com umas coisas: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const variableOffset = text.indexOf('Destrua as coisas') + 'Destrua as '.length + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(variableOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Allows repeated implicit output type names in Llamar address arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un código da cor es uma estrutura.',
      'Uma cor es uma estrutura.',
      'Un word es uma estrutura.',
      'Rotina para converta un código da cor para uma cor:',
      '  Llamar "shlwapi.dll" "ColorRGBToHLS" com',
      '    O código da cor e [clrRGB]',
      '    O endereçamento de una word [*pwHue]',
      '    e O endereçamento de una segunda word [*pwLuminance]',
      '    e O endereçamento de un terceiro word. [*pwSaturation]',
      '  Use la segunda word.',
      '  Use el terceiro word.',
      'para use un word: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const variablesToCheck: [string, number][] = [
      ['segunda word', 7],
      ['terceiro word', 8]
    ];
    for (const [name, declarationLine] of variablesToCheck) {
      const referenceOffset = document.getText().lastIndexOf(name) + 2;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(referenceOffset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, declarationLine);
    }
  });

  test('Declares an allocated local variable for later routine calls', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para adicione un nome para umas alternativas:',
      '  Asignar memoria para uma alternativa.',
      '  Acrescente la alternativa para as alternativas.',
      'Rotina para atribua uma string para uma segunda string:',
      '  Salir.',
      'Rotina para acrescente uma lista em umas listas:',
      '  Salir.',
      'As alternativas são umas alternativas.',
      'Uma alternativa es uma lista.',
      'Un puntero es uma estrutura com 4 bytes.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura com',
      '  Uma lista denominada lista posterior e',
      '  Uma lista denominada lista anterior.',
      'Unas listas são uma estrutura com',
      '  Uma lista denominada lista inicial e',
      '  Uma lista denominada lista final.',
      'Uma string es uma estrutura.',
      'Un nome es un byte.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const callOffset = text.indexOf('la alternativa para') + 4;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 1);

    const routineCallOffset = text.indexOf('Acrescente la alternativa') + 2;
    const routineDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(routineCallOffset)
    );
    assert.ok(routineDefinition);
    assert.equal(routineDefinition.length, 1);
    assert.equal(routineDefinition[0].range.start.line, 5);
  });

  test('Validates list types and variables passed to Asignar memoria para', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura.',
      'Unas listas são uma estrutura.',
      'Un número es uma estrutura.',
      'La contagem es un número.',
      'para faça alocações:',
      '  Asignar memoria para umas listas.',
      '  Asignar memoria para la contagem.',
      '  Asignar memoria para uma variable desconhecida.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Asignar memoria para" only accepts variables and types based on "puntero", "lista", or "listas".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Unknown variable or type "variable desconhecida" after "Asignar memoria para".'
    ).length, 1);
  });

  test('Resolves routine addresses through Direcione, Aponte, and Redirecione', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Un puntero de rotina es un puntero.',
      'para demonstre os direcionamentos:',
      '  Direcione un puntero de rotina para la rotina faça alguma coisa.',
      '  Aponte un puntero de rotina para la rotina faça alguma coisa.',
      '  Redirecione un puntero de rotina para la rotina faça alguma coisa.',
      'para compativelmente faça alguma coisa:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const routineNameOffset = text.indexOf('Direcione un puntero de rotina para la rotina') +
      'Direcione un puntero de rotina para la rotina '.length + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(routineNameOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 6);
  });

  test('Resolves routine addresses stored in structure fields with arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Uma WNDCLASS es uma estrutura com',
      '  Un puntero denominado lpfnWndProc.',
      'La classe da janela es uma WNDCLASS.',
      'Uma janela do programa es un número.',
      'Un wParam es un número.',
      'Un lParam es un número.',
      'Un número es uma estrutura.',
      'Rotina para inicialize la janela do programa:',
      '  Redirecione el lpfnWndProc de la classe da janela para la rotina gerencie as mensagens do Windows usando uma janela do programa e un número denominado mensagem e un wParam e un lParam.',
      'para compativelmente gerencie as mensagens do Windows usando uma janela do programa e un número denominado mensagem e un wParam e un lParam:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const statementOffset = text.indexOf('Redirecione');
    const fieldOffset = text.indexOf('lpfnWndProc', statementOffset);
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Requires routine addresses to use pointer types and compatible routines', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Un número es uma estrutura.',
      'para demonstre os direcionamentos:',
      '  Direcione un número para la rotina faça alguma coisa.',
      'para faça alguma coisa:',
      '  Salir.',
      'para redirecione:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Direcione" only accepts types based on "puntero".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Routine "faça alguma coisa" must be declared with "compativelmente" to provide its address.'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message.includes('No compatible routine found')
    ).length, 0);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Redirecione" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
  });

  test('Parses internal and external Llamar instructions with arguments and returns', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un bipe es un byte.',
      'Un puntero es un byte.',
      'Uma estrutura de exemplo es uma estrutura com',
      '  Un puntero denominado puntero de función.',
      'La estrutura es uma estrutura de exemplo.',
      'Rotina para foo:',
      '  Llamar el puntero de función de la estrutura.',
      'Rotina para bar usando un número:',
      '  Llamar el puntero de función de la estrutura com 1 e el número retornando un número denominado resultado.',
      '  Push el resultado.',
      'Rotina para baz:',
      '  Llamar el puntero de función de la estrutura retornando un número.',
      '  Push el número.',
      'Rotina para feche la área de transferência:',
      '  Llamar "user32.dll" "CloseClipboard".',
      'Rotina para emita un bipe usando un número denominado valor:',
      '  Llamar "user32.dll" "MessageBeep" com el valor retornando un número denominado resultado.',
      '  Push el resultado.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const fieldOffset = text.indexOf('puntero de función de la estrutura') + 2;
    const fieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(fieldDefinition);
    assert.equal(fieldDefinition.length, 1);
    assert.equal(fieldDefinition[0].range.start.line, 4);

    const returnTypeOffset = text.indexOf('número denominado resultado') + 2;
    const returnTypeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(returnTypeOffset)
    );
    assert.ok(returnTypeDefinition);
    assert.equal(returnTypeDefinition.length, 1);
    assert.equal(returnTypeDefinition[0].range.start.line, 0);
  });

  test('Accepts endereçamento of la newly declared type as la Llamar argument', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un status de erro es uma estrutura.',
      'O número identificador do fluxo de entrada padrão es un número igual la 0.',
      'Rotina para obtenha el modo do console:',
      '  Llamar "kernel32.dll" "GetConsoleMode" com',
      '    O número identificador do fluxo de entrada padrão e',
      '    O endereçamento de un número denominado modo do console',
      '    Retornando un status de erro.',
      '  Atribua 1 para el modo do console.',
      'Rotina para obtenha el endereço de un byte:',
      '  Llamar "kernel32.dll" "GetConsoleMode" com',
      '    O endereçamento de un byte denominado endereço de byte.',
      'Rotina para consuma esse byte:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Stores la Llamar return value in an existing routine parameter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'O total global es un número igual la 0.',
      'Uma fração es uma estrutura com',
      '  Un número denominado numerador e',
      '  Un número denominado denominador.',
      'Rotina para multiplique un número por uma fração:',
      '  Llamar "kernel32.dll" "MulDiv" retornando el número.',
      'Rotina para atualize:',
      '  Llamar "kernel32.dll" "GetTickCount" retornando el total global.',
      'Rotina para crie un número:',
      '  Salir.',
      'Rotina para use:',
      '  Crie un número denominado valor local.',
      '  Llamar "kernel32.dll" "GetTickCount" retornando el valor local.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const returnedParameterOffset = document.getText().lastIndexOf('el número') + 3;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(returnedParameterOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 5);

  });

  test('Reserves Llamar in routine names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para llamar:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Llamar" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
  });

  // Returns, local variables, and expressions.
  test('Allows bare Salir statements and rejects values and routine names using the keyword', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para exemplo:',
      '  Salir.',
      '  Salir 0.',
      '  Salir el número.',
      '  Salir falso.',
      'Rotina para salir alguma coisa:',
      '  Escreva "teste" para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const returnValueErrors = diagnostics.filter(diagnostic =>
      diagnostic.message === '"Salir" does not accept la value or variable.'
    );
    assert.equal(returnValueErrors.length, 3);
    assert.ok(returnValueErrors.every(diagnostic =>
      diagnostic.severity === vscode.DiagnosticSeverity.Error
    ));

    const reservedNameErrors = diagnostics.filter(diagnostic =>
      diagnostic.message === '"Salir" is la reserved statement keyword and cannot be used in la routine name.'
    );
    assert.equal(reservedNameErrors.length, 1);
    assert.equal(reservedNameErrors[0].severity, vscode.DiagnosticSeverity.Error);
  });

  test('Requires boolean functions to return sim or não with Diga', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Función para determine se válido:',
      '  Se uma condição for verdadeira, diga sim.',
      'Función para determine se inválido:',
      '  Diga talvez.',
      'Función para determine se sem resposta:',
      '  Escreva "sem retorno" para StdOut.',
      'Función para determine se vazio:'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Diga" requires the boolean literal "sim" or "não".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Boolean functions should contain la valid "Diga sim" or "Diga não" statement.'
    ).length, 3);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message.includes('has no statements')
    ).length, 1);
  });

  test('Parses boolean headers with additional predicate verbs', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un endereço de byte es un puntero para un byte.',
      'Un índice es un endereço de byte.',
      'Uma string es uma estrutura.',
      'Uma lista es uma estrutura.',
      'Uma caixa de texto es uma lista.',
      'Un puntero es uma estrutura.',
      'Función para determine se un índice ultrapassou el fim de uma string:',
      '  Intel $0.',
      'Función para determine se un puntero existe:',
      '  Intel $0.',
      'Función para determine se uma string termina com uma segunda string:',
      '  Intel $0.',
      'Función para determine se uma string começa com uma segunda string:',
      '  Intel $0.',
      'Función para determine se uma string começa com un byte:',
      '  Intel $0.',
      'Función para determine se uma string termina com un byte:',
      '  Intel $0.',
      'Función para determine se uma caixa de texto pode ser refeita:',
      '  Intel $0.',
      'Función para determine se uma caixa de texto pode ser desfeita:',
      '  Intel $0.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(
      diagnostics.filter(diagnostic =>
        diagnostic.message === 'Routine name is required.' ||
        diagnostic.message.startsWith('Unknown routine parameter type ')
      ),
      []
    );
  });

  test('Allows boolean functions with Intel instructions to manage their own return', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Función para determine se codificado:',
      '  Intel $C7C001000000.',
      '  Intel $8B9D08000000.',
      'Función para determine se texto:',
      '  Escreva "Intel" para StdOut.',
      'Función para determine se comentário:',
      '  Escreva "teste" para StdOut. \\ Intel $C7C001000000'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Boolean functions should contain la valid "Diga sim" or "Diga não" statement.'
    ).length, 2);
  });

  test('Rejects Diga in ordinary routines and routine names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para diga sim:',
      '  Diga sim.',
      'Rotina para comum:',
      '  Diga não.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Diga" can only be used in la boolean function.'
    ).length, 2);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Diga" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
  });

  test('Preserves routine variables with original-name bindings', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'O valor global es un número.',
      'Rotina para crie un número:',
      '  Salir.',
      'Rotina para normalize un número:',
      '  Salir.',
      'Rotina para subdivida un número denominado valor e un número denominado quantidade:',
      '  Privatizar el valor.',
      '  Privatizar la quantidade.',
      '  Desloque el valor 16 bits para la direita.',
      '  Privatizar el valor.',
      '  Privatizar la variable inexistente.',
      '  Privatizar número.',
      'Rotina para teste:',
      '  Crie un número denominado valor local.',
      '  Privatizar el valor local.',
      '  Privatizar el valor global.',
      '  Normalize el valor local original.',
      '  Normalize el valor global original.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    const preserveErrors = diagnostics.filter(diagnostic =>
      diagnostic.message === '"Privatizar" must be followed by la definite article and the name of la variable.'
    );
    assert.equal(preserveErrors.length, 2);
    assert.ok(preserveErrors.every(diagnostic =>
      diagnostic.severity === vscode.DiagnosticSeverity.Error
    ));

    const document = await vscode.workspace.openTextDocument(docUri);
    for (const testCase of [
      { name: 'valor local original', expectedLine: 14 },
      { name: 'valor global original', expectedLine: 1 }
    ]) {
      const offset = document.getText().lastIndexOf(testCase.name);
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, testCase.expectedLine);
    }
  });

  test('Reserves Privatizar in routine names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para privatizar un número:',
      '  Escreva "teste" para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Privatizar" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
  });

  test('Parses arithmetic assignment operators from left to right', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para faça algo com un número e un segundo número:',
      '  Atribua el número mais 2 menos 1 vezes el número dividido por 2 para el segundo número.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Parses unary numeric signs and fraction division in assignments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma fração es uma estrutura.',
      'Rotina para exemplifique com un número, un segundo número, uma fração:',
      '  Atribua - el número para el segundo número.',
      '  Atribua + el número para el segundo número.',
      '  Atribua el número / el segundo número para la fração.',
      '  Atribua el número / 123 para la fração.',
      '  Atribua 456 / el segundo número para la fração.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Parses both string concatenation operators in output expressions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para faça algo:',
      '  Escreva "Olá, " junto com el nome junto com el sobrenome seguido de "!" para StdOut.',
      '  Escreva "junto com seguido de" junto com "!" para StdOut.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Declares local variables through routine-call arguments and resolves their types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para foo:',
      '  bar 42.',
      '  bar un número denominado contagem.',
      '  baz la contagem.',
      '  bar un segundo número.',
      '  baz el segundo número.',
      '  Atribua 123 para un número denominado valor de exemplo.',
      'Rotina para bar un número:',
      '  Salir.',
      'Rotina para baz un número:',
      '  Salir.',
      'Rotina para atribua un número para un segundo número:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const cases = [
      { call: 'bar 42', expectedLine: 8 },
      { call: 'bar un número denominado contagem', expectedLine: 8 },
      { call: 'baz la contagem', expectedLine: 10 },
      { call: 'bar un segundo número', expectedLine: 8 },
      { call: 'baz el segundo número', expectedLine: 10 },
      { call: 'Atribua 123', expectedLine: 12 }
    ];
    for (const testCase of cases) {
      const offset = text.indexOf(testCase.call) + 1;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition, testCase.call);
      assert.equal(definition.length, 1, testCase.call);
      assert.equal(definition[0].range.start.line, testCase.expectedLine, testCase.call);
    }

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Declares la local variable from one routine argument without consuming later arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para adicione uma string para uns conjuntos de texto:',
      '  Crie un conjunto de texto usando la string.',
      '  Acrescente el conjunto de texto para os conjuntos de texto.',
      'Rotina para crie un conjunto de texto usando uma string:',
      '  Salir.',
      'Rotina para acrescente uma lista para umas listas:',
      '  Salir.',
      'Uma lista es uma estrutura.',
      'Un conjunto de texto es uma lista com uma string.',
      'Un caractere es un byte.',
      'Un puntero es uma estrutura com 4 bytes.',
      'Un endereço de byte es un puntero para un byte.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Declares multiple local variables from separate routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma word es uma estrutura com',
      '  Un byte denominado byte inicial e',
      '  Un byte denominado byte final.',
      'Uma word de ordem inferior es uma word.',
      'Uma word de ordem superior es uma word.',
      'Un número es uma estrutura com',
      '  Un byte denominado primeiro byte,',
      '  Un byte denominado segundo byte,',
      '  Un byte denominado terceiro byte,',
      '  Un byte denominado quarto byte,',
      '  Uma word de ordem inferior sob el primeiro byte,',
      '  Uma word de ordem superior sob el terceiro byte.',
      'Uma string es uma estrutura.',
      'Uma cifra hexadecimal es uma string.',
      'Rotina para converta un número para uma cifra hexadecimal:',
      '  Subdivida el número em un word e uma segunda word.',
      '  Converta la word para la cifra hexadecimal.',
      '  Converta la segunda word para uma segunda cifra hexadecimal.',
      '  Acrescente la segunda cifra hexadecimal para la cifra hexadecimal.',
      'Rotina para subdivida un número em uma word e uma segunda word:',
      '  Salir.',
      'Rotina para acrescente uma string para uma segunda string:',
      '  Salir.',
      'Rotina para converta uma word para uma cifra hexadecimal:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves routine parameter types for rounded-box phrases', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un twip es un número.',
      'Uma coordenada es uns twips.',
      'Un par de números es uma estrutura.',
      'Uma localização es un par de números com',
      '  Uma coordenada denominada coordenada X [left] e',
      '  Uma coordenada denominada coordenada Y. [top]',
      'Uma caixa es uma estrutura com',
      '  Uma coordenada denominada coordenada X1, [left]',
      '  Uma coordenada denominada coordenada Y1, [top]',
      '  Uma coordenada denominada coordenada X2, [right]',
      '  Uma coordenada denominada coordenada Y2, [bottom]',
      '  Uma localização denominada canto superior esquerdo sob la coordenada X1, [left-top]',
      '  Uma localização denominada canto inferior direito sob la coordenada X2, [right-bottom]',
      '  Uma localização denominada canto esquerdo superior sob la coordenada X1, [top-left]',
      '  Uma localização denominada canto direito inferior sob la coordenada X2. [bottom-right]',
      'Uma caixa arredondada es uma caixa com',
      '  Uma coordenada denominada coordenada X1,',
      '  Uma coordenada denominada coordenada Y1,',
      '  Uma coordenada denominada coordenada X2,',
      '  Uma coordenada denominada coordenada Y2,',
      '  Uma localização denominada canto superior esquerdo sob la coordenada X1,',
      '  Uma localização denominada canto inferior direito sob la coordenada X2, e',
      '  Un raio.',
      'Un raio es un twip.',
      'Uma fração es un número.',
      'Un percentual es un número.',
      'Uma cor es uma estrutura.',
      'Un hRgn es un puntero.',
      'Un puntero es uma estrutura.',
      'Rotina para mude uma caixa arredondada usando un raio:',
      '  Intel $0.',
      'Función para determine se uma localização está em uma caixa arredondada:',
      '  Intel $0.',
      'Función para determine se uma localização está sobre uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para crie uma hRgn usando uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para pinte uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para pinte uma caixa arredondada com uma cor:',
      '  Intel $0.',
      'Rotina para crie uma hRgn usando uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para cubra internamente uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para cubra somente dentro de uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para cubra somente fora de uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para cubra externamente uma caixa arredondada:',
      '  Intel $0.',
      'Rotina para redimensione proporcionalmente uma caixa arredondada usando uma fração:',
      '  Intel $0.',
      'Rotina para redimensione proporcionalmente uma caixa arredondada para un percentual:',
      '  Intel $0.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.match(
      diagnostics[0].message,
      /Identificador "crie" \(routine\) já declarado en el diretório\./u
    );
    assert.equal(diagnostics[0].severity, vscode.DiagnosticSeverity.Error);
  });

  test('Diagnoses local variables that reuse routine parameter names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para foo un byte:',
      '  Adicione 1 para el byte.',
      '  Bar un byte.',
      'para bar un byte:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const duplicateDiagnostic = vscode.languages.getDiagnostics(docUri).find(
      diagnostic => diagnostic.message.includes('already declared in this routine')
    );
    assert.ok(duplicateDiagnostic);
    assert.deepEqual(
      duplicateDiagnostic.range,
      new vscode.Range(new vscode.Position(2, 9), new vscode.Position(2, 13))
    );
  });

  test('Resolves type definitions within local-variable routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un caractere es un byte.',
      'Rotina para foo:',
      '  bar un caractere.',
      'Rotina para bar un byte:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const callOffset = text.indexOf('bar un caractere') + 1;
    const callDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(callDefinition);
    assert.equal(callDefinition.length, 1);
    assert.equal(callDefinition[0].range.start.line, 3);

    const typeOffset = text.indexOf('caractere', text.indexOf('bar un')) + 2;
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(typeOffset)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 0);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Does not resolve routine calls when an existing argument has an incompatible type', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma string es uma estrutura.',
      'La mensagem es uma string.',
      'Rotina para execute:',
      '  llamar la mensagem.',
      'Rotina para llamar un número:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('llamar la mensagem') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.deepEqual(definition, []);
  });

  test('Passes unit-scale numeric locals to scalar routine parameters', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma string es uma estrutura.',
      'Un trecho es uma string.',
      'Uma contagem es un número.',
      'para faça algo com un trecho:',
      '  Atribua 0 para un número denominado quantidade de caracteres NULL restantes.',
      '  Remova os caracteres finais desde el trecho usando la quantidade de caracteres NULL restantes.',
      'Rotina para remova os caracteres finais desde uma string usando uma contagem;',
      'Rotina para remova os bytes finais desde uma string usando uma contagem: salir.',
      'para atribua un número para un segundo número: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Passes numeric values to derived scalar routine parameters', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para faça algo com un número e uma caixa:',
      '  Mova la caixa usando el número e 0.',
      'para mova uma caixa usando uns x-twips e uns y-twips: salir.',
      'Uns x-twips são uns twips.',
      'Uns y-twips são uns twips.',
      'Un twip es un número.',
      'Un número es uma estrutura.',
      'Uma caixa es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Mova la caixa') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Local variables shadow global variables with the same name', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma string es uma estrutura.',
      'O nome es un número.',
      'Rotina para execute:',
      '  Atribua "João" para uma string denominada nome.',
      '  consuma el nome.',
      'Rotina para atribua uma string para uma segunda string:',
      '  Salir.',
      'Rotina para consuma uma string:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const callOffset = text.indexOf('consuma el nome') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 8);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Diagnoses missing routines and unresolved variables passed to routine parameters', async () => {
    await activate(docUri);
    const updateContent = async (lines: string[]) => {
      const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
      await setTestContent(lines.join('\n'));
      await diagnosticsUpdated;
      return vscode.languages.getDiagnostics(docUri);
    };

    const missingRoutineDiagnostics = await updateContent([
      'Uma string es uma estrutura.',
      'Rotina para bar:',
      '  Baz la string.',
      '  Salir.'
    ]);
    assert.equal(missingRoutineDiagnostics.filter(diagnostic =>
      diagnostic.message.includes('No compatible routine found')
    ).length, 1);

    const missingVariableDiagnostics = await updateContent([
      'Uma string es uma estrutura.',
      'Rotina para bar:',
      '  Baz la string.',
      '  Salir.',
      'Rotina para baz uma string:',
      '  Salir.'
    ]);
    assert.equal(missingVariableDiagnostics.filter(diagnostic =>
      diagnostic.message.includes('Unknown variable "string"')
    ).length, 1);
    assert.equal(missingVariableDiagnostics.filter(diagnostic =>
      diagnostic.message.includes('No compatible routine found')
    ).length, 0);

    const globalVariableDiagnostics = await updateContent([
      'Uma string es uma estrutura.',
      'La string es uma string igual la "teste".',
      'Rotina para bar:',
      '  Baz la string.',
      '  Salir.',
      'Rotina para baz uma string:',
      '  Salir.'
    ]);
    assert.deepEqual(globalVariableDiagnostics, []);

    const localVariableDiagnostics = await updateContent([
      'Uma string es uma estrutura.',
      'Rotina para bar:',
      '  Baz uma string.',
      '  Salir.',
      'Rotina para baz uma string:',
      '  Salir.'
    ]);
    assert.deepEqual(localVariableDiagnostics, []);

    const wrongArityDiagnostics = await updateContent([
      'Uma string es uma estrutura.',
      'Rotina para foo:',
      '  Baz uma string.',
      '  Salir.',
      'Rotina para baz:',
      '  Salir.'
    ]);
    const wrongArityError = wrongArityDiagnostics.find(diagnostic =>
      diagnostic.message.includes('No compatible routine found for "Baz uma string"')
    );
    assert.ok(wrongArityError);
  });

  test('Accepts scalar literals when routine parameters use plural type names', async () => {
    await activate(docUri);
    const updateContent = async (lines: string[]) => {
      const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
      await setTestContent(lines.join('\n'));
      await diagnosticsUpdated;
      return vscode.languages.getDiagnostics(docUri);
    };

    const pluralParameterDiagnostics = await updateContent([
      'Un número es uma estrutura.',
      'Un quadrado es un número.',
      'Uma palavra de ordem es un número.',
      'para exemplifique:',
      '  Pinte 5 quadrados.',
      '  Pinte 1/2 palavras de ordem.',
      'para pinte uns quadrados:',
      '  Salir.',
      'para pinte umas palavras de ordem:',
      '  Salir.'
    ]);
    assert.deepEqual(pluralParameterDiagnostics, []);

    const singularParameterDiagnostics = await updateContent([
      'Un número es uma estrutura.',
      'Un quadrado es un número.',
      'para exemplifique:',
      '  Pinte 5 quadrados.',
      'para pinte un quadrado:',
      '  Salir.'
    ]);
    assert.equal(
      singularParameterDiagnostics.filter(diagnostic =>
        diagnostic.message === 'No compatible routine found for "Pinte 5 quadrados".'
      ).length,
      1
    );
  });

  test('Resolves scalar routine calls by the grammatical number of their arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un quadrado es un número.',
      'para faça algo:',
      '  Pinte un quadrado.',
      '  Pinte el quadrado.',
      '  Pinte uns quadrados.',
      '  Pinte 1 quadrado.',
      '  Pinte 1/2 quadrado.',
      '  Pinte 3 quadrados.',
      '  Pinte 3+1/2 quadrados.',
      'para pinte un quadrado:',
      '  Salir.',
      'para pinte uns quadrados:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    for (const testCase of [
      { call: 'Pinte un quadrado', expectedLine: 10 },
      { call: 'Pinte el quadrado', expectedLine: 10 },
      { call: 'Pinte uns quadrados', expectedLine: 12 },
      { call: 'Pinte 1 quadrado', expectedLine: 12 },
      { call: 'Pinte 1/2 quadrado', expectedLine: 12 },
      { call: 'Pinte 3 quadrados', expectedLine: 12 },
      { call: 'Pinte 3+1/2 quadrados', expectedLine: 12 }
    ]) {
      const callOffset = text.indexOf(testCase.call) + 1;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(callOffset)
      );
      assert.ok(definition, testCase.call);
      assert.equal(definition.length, 1, testCase.call);
      assert.equal(definition[0].range.start.line, testCase.expectedLine, testCase.call);
    }
  });

  test('Accepts singular scalar type names after integer and fraction literals', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para faça algo:',
      '  Pinte 1 quadrado.',
      '  Pinte 1 quadrados.',
      '  Pinte 2 quadrados.',
      '  Pinte 1/2 quadrado.',
      '  Pinte 1/2 quadrados.',
      '  Pinte 2+1/2 quadrados.',
      '  Pinte 1 quadrado en la diagonal.',
      '  Pinte 2 quadrados en la diagonal.',
      '  Pinte 1/2 quadrado en la diagonal.',
      '  Pinte 2+1/2 quadrados en la diagonal.',
      'para pinte uns quadrados: salir.',
      'para pinte uns quadrados en la diagonal: salir.',
      'para pinte uns twips: salir.',
      'Un quadrado são 1440 unidades numesricas.',
      'Uma unidade numesrica es un número.',
      'Un twip es un número.',
      'Un número es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Splits scalar literal arguments after la structure argument', async () => {
    await activate(docUri);
    const updateContent = async (lines: string[]) => {
      const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
      await setTestContent(lines.join('\n'));
      await diagnosticsUpdated;
      return vscode.languages.getDiagnostics(docUri);
    };
    const lines = [
      'Un pixel são 15 twips.',
      'Un twip es un número.',
      'Un número es uma estrutura.',
      'Uma folha es uma caixa.',
      'Uma caixa es uma estrutura.',
      'para faça algo com uma folha:',
      '  Faça la folha 1056 pixels por 816 pixels.',
      'para faça uma caixa uns twips por uns outros twips: salir.'
    ];

    assert.deepEqual(await updateContent(lines), []);
    let document = await vscode.workspace.openTextDocument(docUri);
    let text = document.getText();
    const callOffset = text.indexOf('Faça la folha') + 1;
    let definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 7);
    const scalarTypeOffset = text.indexOf('pixels', text.indexOf('Faça la folha')) + 1;
    definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(scalarTypeOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 0);

    const invalidCall = '  Faça la folha 1056 pixels por com 816 pixels.';
    const invalidDiagnostics = await updateContent(
      lines.map(line => line.includes('Faça la folha') ? invalidCall : line)
    );
    assert.equal(
      invalidDiagnostics.filter(diagnostic =>
        diagnostic.message ===
          `No compatible routine found for "${invalidCall.trim().replace(/\.$/u, '')}".`
      ).length,
      1
    );

    document = await vscode.workspace.openTextDocument(docUri);
    text = document.getText();
    const variableOffset = text.indexOf('folha', text.indexOf(invalidCall)) + 1;
    definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(variableOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 5);

    const invalidScalarTypeOffset =
      text.indexOf('pixels', text.indexOf(invalidCall)) + 1;
    definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(invalidScalarTypeOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 0);

    const articleCall =
      '  Faça la folha com uns 1056 pixels por uns 816 pixels.';
    const articleDiagnostics = await updateContent(lines.map(line => {
      if (line.includes('Faça la folha')) {
        return articleCall;
      }
      if (line.includes('faça uma caixa uns twips')) {
        return 'para faça uma caixa com uns twips por uns outros twips: salir.';
      }
      return line;
    }));
    assert.equal(
      articleDiagnostics.filter(diagnostic =>
        diagnostic.message ===
          `No compatible routine found for "${articleCall.trim().replace(/\.$/u, '')}".`
      ).length,
      1
    );
  });

  test('Resolves local and type arguments followed by contracted definite-article arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    const lines = [
      'Un twip es un número.',
      'Un número es uma estrutura.',
      'Uma caixa es uma estrutura.',
      'para falhe:',
      '  Faça uma caixa denominada nova caixa uns twips por uns outros twips.',
      '  Faça la nova caixa uns twips por uns outros twips.',
      '  Faça uma outra caixa uns twips por uns outros twips.',
      '  Faça la outra caixa 136 twips por 136 twips.',
      'para faça uma caixa uns twips por uns outros twips: salir.'
    ];
    await setTestContent(lines.join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Faça uma caixa') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 8);

    const newBoxOffset =
      document.getText().indexOf('Faça la nova caixa') + 'Faça la '.length + 1;
    const newBoxDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(newBoxOffset)
    );
    assert.ok(newBoxDefinition);
    assert.equal(newBoxDefinition.length, 1);
    assert.equal(newBoxDefinition[0].range.start.line, 4);

    const otherBoxOffset =
      document.getText().indexOf('Faça la outra caixa') + 'Faça la '.length + 1;
    const otherBoxDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(otherBoxOffset)
    );
    assert.ok(otherBoxDefinition);
    assert.equal(otherBoxDefinition.length, 1);
    assert.equal(otherBoxDefinition[0].range.start.line, 6);
  });

  test('Resolves la type cast followed by la contracted preposition phrase', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma folha es uma estrutura.',
      'Uma página es uma estrutura.',
      'para inicie uma folha:',
      '  Inicie la folha tal como uma página no modo retrato.',
      'para inicie uma página no modo retrato: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Inicie la folha') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 4);

    const typeOffset =
      document.getText().indexOf('página', document.getText().indexOf('tal como')) + 1;
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeTypeDefinitionProvider',
      docUri,
      document.positionAt(typeOffset)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 1);
  });

  test('Resolves routine arguments separated by la multiword parameter phrase', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para inicie uma folha e un título de índice remissivo:',
      '  Inicie la folha no modo retrato usando el título de índice remissivo.',
      'para inicie uma folha no modo retrato usando un título de índice remissivo:',
      '  salir.',
      'Uma folha es uma estrutura.',
      'Un título de índice remissivo es uma string.',
      'Uma string es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Inicie la folha') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Resolves contracted routine arguments with slash-containing global names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para faça algo com un número e un múltiplo imediato:',
      '  Arredonde el número usando el múltiplo imediato de la quantidade de twips/pixel.',
      'Para arredonde un número usando un múltiplo imediato de un segundo número: salir.',
      'Un múltiplo imediato es un número.',
      'La quantidade de twips/pixel es uns twips.',
      'Un twip es un número.',
      'Un número es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Arredonde') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Accepts routine literals for parameter base types and enforces their ranges', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma contagem es un número.',
      'Uma fração es uma estrutura.',
      'Uma proporção es uma fração.',
      'Un texto hexadecimal es uma estrutura.',
      'Un código hexadecimal es un texto hexadecimal.',
      'Uma string es uma estrutura.',
      'Uma frase es uma string.',
      'O resultado es uma string igual la "exemplo".',
      'Rotina para faça algo:',
      '  Remova os caracteres finais desde el resultado usando 1.',
      '  Receba 0.',
      '  Receba 255.',
      '  Use -2147483648.',
      '  Use 2147483647.',
      '  Divida -2/5.',
      '  Divida -2+1/5.',
      '  Leia $DeAdC0dE.',
      '  Leia "Este es un exemplo de uma string literal".',
      '  Receba 256.',
      '  Use 2147483648.',
      'Rotina para remova os caracteres finais desde uma string usando uma contagem:',
      '  Salir.',
      'Rotina para receba un byte:',
      '  Salir.',
      'Rotina para use un número:',
      '  Salir.',
      'Rotina para divida uma proporção:',
      '  Salir.',
      'Rotina para leia un código hexadecimal:',
      '  Salir.',
      'Rotina para leia uma frase:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(
      diagnostics.filter(diagnostic =>
        diagnostic.message === 'No compatible routine found for "Receba 256".'
      ).length,
      1
    );
    assert.equal(
      diagnostics.filter(diagnostic =>
        diagnostic.message === 'No compatible routine found for "Use 2147483648".'
      ).length,
      1
    );
    assert.equal(diagnostics.length, 2, diagnostics.map(diagnostic => diagnostic.message).join('\n'));
  });

  test('Resolves numeric expressions as routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un número es uma estrutura.',
      'Uma contagem es un número.',
      'O resultado es uma string.',
      'O comprimento es un número.',
      'para faça algo:',
      '  Remova os caracteres finais desde el resultado usando el comprimento menos 1.',
      'para remova os caracteres finais desde uma string usando uma contagem:',
      '  salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves routine overloads through derived types from most to least specific', async () => {
    await activate(docUri);
    const updateContent = async (lines: string[]) => {
      const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
      await setTestContent(lines.join('\n'));
      await diagnosticsUpdated;
    };

    await updateContent([
      'Un número es uma estrutura.',
      'Uma contagem es un número.',
      'Uma quantidade es un número.',
      'Un contador es uma contagem.',
      'Rotina para foo:',
      '  Baz un contador.',
      'Rotina para baz uma contagem:',
      '  Salir.',
      'Rotina para baz un número:',
      '  Salir.'
    ]);

    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Baz un contador') + 1;
    const specificDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(specificDefinition);
    assert.equal(specificDefinition.length, 1);
    assert.equal(specificDefinition[0].range.start.line, 6);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    await updateContent([
      'Un número es uma estrutura.',
      'Uma contagem es un número.',
      'Un contador es uma contagem.',
      'Rotina para foo:',
      '  Baz un contador.',
      'Rotina para baz un número:',
      '  Salir.'
    ]);

    const fallbackDocument = await vscode.workspace.openTextDocument(docUri);
    const fallbackOffset = fallbackDocument.getText().indexOf('Baz un contador') + 1;
    const fallbackDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      fallbackDocument.positionAt(fallbackOffset)
    );
    assert.ok(fallbackDefinition);
    assert.equal(fallbackDefinition.length, 1);
    assert.equal(fallbackDefinition[0].range.start.line, 5);
    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  // Conditions, control flow, and argument variants.
  test('Parses conditional blocks and resolves their boolean conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para foo:',
      '  Se válido,',
      '    Bar;',
      '    Salir.',
      'Función para determine se válido:',
      '  Diga sim.',
      'Rotina para bar:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
  });

  test('Resolves equality conditions with contracted second parameters', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un subtexto es uma string.',
      'O subtexto es un subtexto.',
      'O segmento es un subtexto.',
      'para faça algo:',
      '  Se el segmento for igual para el subtexto,',
      '    salir.',
      'para determine se uma string es igual la uma segunda string:',
      '  diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Parses loop control instructions and keeps block variables in routine scope', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Rotina para faça algo:',
      '  Se válido,',
      '    Atribua "oi" para uma string denominada string de teste.',
      '  Bar la string de teste.',
      '  Laço.',
      '    Atribua "olá" para uma string denominada nova string.',
      '    Se válido, repetir.',
      '    Interrumpir.',
      '  Repetir.',
      '  Bar la nova string.',
      'Rotina para atribua uma string para uma segunda string:',
      '  Salir.',
      'Rotina para bar uma string:',
      '  Salir.',
      'Función para determine se válido:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Rejects arguments on loop control instructions and reserves their names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para laço algo:',
      '  Laço 1.',
      '  Interrumpir agora.',
      '  Repetir outra vez.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Laço" is la reserved statement keyword and cannot be used in la routine name.'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Laço" does not accept an argument.'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Interrumpir" does not accept an argument.'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === '"Repetir" does not accept an argument.'
    ).length, 1);
  });

  test('Resolves conditional boolean functions with typed arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma contagem es un número.',
      'Rotina para foo contendo uma contagem:',
      '  Se la contagem for 2,',
      '    Salir.',
      'Función para determine se un número es un segundo número:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const predicateOffset = document.getText().indexOf('for 2') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 5);
  });

  test('Resolves boolean conditions with contracted context arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para inicie uma caixa de texto:',
      '  Limpe uma linha de texto.',
      '  Se la linha de texto en la caixa de texto não estiver selecionada, salir.',
      'Función para determine se uma linha de texto em uma caixa de texto está selecionada: diga sim.',
      'para limpe uma linha de texto: salir.',
      'Uma linha de texto es uma estrutura.',
      'Uma caixa de texto es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const predicateOffset = document.getText().indexOf('estiver') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Resolves fields declared on la global variable in routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'La tela es uma estrutura com uma caixa.',
      'Uma imagem es uma estrutura.',
      'Uma caixa es uma estrutura.',
      'para faça algo com uma imagem:',
      '  Centralize la imagem en la caixa de la tela (horizontalmente).',
      'para centralize uma imagem em uma caixa (horizontalmente): salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Centralize la imagem') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 5);

    const fieldOffset = document.getText().indexOf('caixa de la tela') + 2;
    const fieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(fieldDefinition);
    assert.equal(fieldDefinition.length, 1);
    assert.equal(fieldDefinition[0].range.start.line, 0);
  });

  test('Resolves estar predicates and derived types in conditional expressions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.',
      'Un subtexto es uma string.',
      'para faça algo com un subtexto:',
      '  Se el subtexto estiver em branco, salir.',
      'Función para determine se uma string está em branco:',
      '  Intel $B801000000.',
      '  Intel $8B9D08000000.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const predicateOffset = document.getText().indexOf('estiver') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 9);

    const variableOffset = document.getText().indexOf('subtexto', document.getText().indexOf('Se '));
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeTypeDefinitionProvider',
      docUri,
      document.positionAt(variableOffset + 2)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 6);
  });

  test('Resolves boolean conditions with indefinite type arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un contador es un número.',
      'para faça algo com un número:',
      '  Se un contador estiver ultrapassando el número, salir.',
      'para determine se un contador está ultrapassando un número:',
      '  diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test.skip('Resolves computed-field access after divided por la in an expression', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un twip es un número.',
      'Uma largura es un twip.',
      'Uma quantidade de caracteres es uns twips.',
      'Uma string es uma estrutura.',
      'para faça algo com uma largura e uma segunda largura e uma string:',
      '  Atribua la largura menos la segunda largura dividido por la quantidade de caracteres de la string para un número.',
      'para atribua la quantidade de caracteres de una string para uma quantidade de caracteres: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves boolean conditions using la named Llamar return variable', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'para faça algo:',
      '  Llamar "exemplo.dll" "funcao" retornando un novo número.',
      '  Se el novo número for 0, salir.',
      'para determine se un número es un segundo número: diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const referenceOffset = text.indexOf('el novo número for') + 3;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(referenceOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Reports out-of-range integer literals in boolean conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'para faça algo un número:',
      '  Se el número for 2147483648, salir.',
      '  Se el número for 2147483647, salir.',
      'para determine se un número es un segundo número: diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(
      diagnostics[0].message,
      'Integer literal "2147483648" is outside the supported signed 32-bit range.'
    );
    const document = await vscode.workspace.openTextDocument(docUri);
    assert.equal(
      document.getText().slice(
        document.offsetAt(diagnostics[0].range.start),
        document.offsetAt(diagnostics[0].range.end)
      ),
      '2147483648'
    );
  });

  test('Resolves integer literals against byte parameters in boolean conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para faça algo com un byte:',
      '  Se el byte estiver entre 48 e 57,',
      '    Salir.',
      'para determine se un byte está entre un segundo byte e un terceiro byte: diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const conditionOffset = document.getText().indexOf('estiver entre');
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(conditionOffset + 2)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Resolves boolean calls through alternate header parameter types', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Un número es uma estrutura.',
      'Uma figura geomestrica es un puntero.',
      'para faça algo com uma figura geomestrica:',
      '  Se la figura geomestrica for inexistente, salir.',
      'para determine se un puntero es un segundo puntero;',
      'para determine se un número es un segundo número:',
      '  diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves boolean predicates followed by la preposition and second parameter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Rotina para teste un subtexto e uma string:',
      '  Se el subtexto estiver en la string, salir.',
      'Función para determine se uma string está em uma segunda string:',
      '  Diga sim.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.',
      'Un subtexto es uma string.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const predicateOffset = document.getText().indexOf('estiver') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Ends boolean routine parameter names at ou', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'para determine se un número es un segundo número ou menos;',
      'para determine se un número es un segundo número ou menor;',
      'para determine se un número es menor ou igual la un segundo número: diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(
      diagnostics.filter(diagnostic =>
        diagnostic.message.startsWith('Unknown routine parameter type ')
      ),
      []
    );
  });

  test('Resolves boolean conditions using locals introduced by calls inside loops', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para cite uma string:',
      '  Lance un subtexto sobre la string.',
      '  Laço.',
      '    Se el subtexto estiver em branco, interrumpir.',
      '  Repetir.',
      'Rotina para lance un subtexto sobre uma string:',
      '  Intel $8B8508000000.',
      '  Intel $8B9D0C000000.',
      '  Intel $8B8B00000000.',
      '  Intel $898800000000.',
      '  Intel $8B8B04000000.',
      '  Intel $898804000000.',
      'Función para determine se uma string está em branco:',
      '  Intel $B801000000.',
      '  Intel $8B9D08000000.',
      '  Intel $833B00.',
      '  Intel $0F8410000000.',
      '  Intel $8B5304.',
      '  Intel $3B13.',
      '  Intel $0F8C05000000.',
      '  Intel $B800000000.',
      'Un puntero es uma estrutura.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.',
      'Un subtexto es uma string.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'No boolean function found for condition "el subtexto estiver em branco".'
    ).length, 0, diagnostics.map(diagnostic => diagnostic.message).join('\n'));

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const predicateOffset = text.indexOf('estiver') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(predicateOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 12);

    const variableOffset = text.indexOf('subtexto', text.indexOf('Se '));
    const typeDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeTypeDefinitionProvider',
      docUri,
      document.positionAt(variableOffset + 2)
    );
    assert.ok(typeDefinition);
    assert.equal(typeDefinition.length, 1);
    assert.equal(typeDefinition[0].range.start.line, 27);
  });

  test.skip('Resolves appended structure fields and derived string arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'As aspas duplas são un byte igual la 34.',
      'Un puntero es uma estrutura.',
      'Uma cifra hexadecimal es uma estrutura.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.',
      'Un subtexto es uma string.',
      'Rotina para cite uma string:',
      '  Atribua as aspas duplas para uma segunda string.',
      '  Lance un subtexto sobre la string.',
      '  Laço.',
      '    Se el subtexto estiver em branco, interrumpir.',
      '    Acrescente el conteúdo de el caractere inicial de el subtexto para la segunda string.',
      '  Repetir.',
      '  Acrescente as aspas duplas para la segunda string.',
      '  Atribua la segunda string para la string.',
      'Rotina para acrescente un byte para uma string:',
      '  Salir.',
      'Rotina para lance un subtexto sobre uma string:',
      '  Intel $8B8508000000.',
      '  Intel $8B9D0C000000.',
      '  Intel $8B8B00000000.',
      '  Intel $898800000000.',
      '  Intel $8B8B04000000.',
      '  Intel $898804000000.',
      'Rotina para acrescente un puntero para uma string:',
      '  Converta el puntero para uma segunda string.',
      '  Acrescente la segunda string para la string.',
      'Rotina para acrescente uma string para uma segunda string:',
      '  Se la string estiver em branco, salir.',
      'Rotina para converta un puntero para uma string:',
      '  Converta el puntero para la string tal como uma cifra hexadecimal.',
      'Rotina para converta un puntero para uma cifra hexadecimal:',
      '  Salir.',
      'Función para determine se uma string está em branco:',
      '  Intel $B801000000.',
      '  Intel $8B9D08000000.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
  });

  test('Allows concatenating convertible non-string values in string routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma string es uma estrutura.',
      'Uma fração es uma estrutura com',
      '  Un número denominado numerador e',
      '  Un número denominado denominador.',
      'Un numeral misto es uma estrutura com',
      '  Un número denominado número inteiro e',
      '  Uma fração.',
      'Rotina para faça algo com un numeral misto e uma string:',
      '  Acrescente el numerador de el numeral misto seguido de "/" junto com el denominador de el numeral misto para la string.',
      'Rotina para atribua un número para uma string:',
      '  Salir.',
      'Rotina para acrescente uma string para uma segunda string:',
      '  Salir.',
      'Rotina para atribua uma string para uma segunda string:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const appendOffset = document.getText().indexOf('Acrescente') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(appendOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 12);
  });

  test('Ignores não in boolean conditions and rejects it in boolean headers', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Rotina para foo usando un número:',
      '  Se el número não for positivo, salir.',
      'Función para determine se un número es positivo:',
      '  Diga sim.',
      'Función para determine se un byte es algum caractere não-alfanumesrico:',
      '  Diga sim.',
      'Función para determine se un número não es negativo:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.length, 1);
    assert.equal(
      diagnostics[0].message,
      '"não" cannot be part of la boolean function header.'
    );

    const document = await vscode.workspace.openTextDocument(docUri);
    const conditionOffset = document.getText().indexOf('positivo', document.getText().indexOf('Se '));
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(conditionOffset + 2)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 3);
  });

  test('Resolves nada as algo in boolean conditions', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para faça algo:',
      '  Se nada estiver selecionado, salir.',
      'Función para determine se algo está selecionado:',
      '  Diga sim.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const conditionOffset = document.getText().indexOf('selecionado');
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(conditionOffset + 2)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Normalizes routine prepositions and contractions when resolving calls', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para foo:',
      '  Bar para el número.',
      'Rotina para bar para el número:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Bar para el número') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test('Matches contracted routine prepositions to uncontracted header names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un trecho es uma string.',
      'para faça algo com un trecho:',
      '  Elimine os resíduos no trecho.',
      'para elimine os resíduos em uma string: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Elimine os resíduos') + 2;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 4);
  });

  test.skip('Keeps routine parameter prepositions distinct while matching their synonyms', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un contador es un número.',
      'Rotina para exemplifique:',
      '  Foo un contador.',
      '  Atribua 0 para un contador denominado segundo contador.',
      '  Foo para el segundo contador.',
      '  Foo em un contador denominado terceiro contador.',
      '  Atribua 1 para un contador denominado quarto contador.',
      '  Foo com el quarto contador.',
      '  Foo usando un contador denominado quinto contador.',
      '  Foo com un sexto contador.',
      'para foo un contador:',
      '  Salir.',
      'para foo para un contador:',
      '  Salir.',
      'para foo com un contador:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    for (const [callText, expectedLine] of [
      ['Foo un contador', 11],
      ['Foo para el segundo contador', 13],
      ['Foo em un contador', 13],
      ['Foo com el quarto contador', 15],
      ['Foo usando un contador', 15]
    ] as const) {
      const offset = document.getText().indexOf(callText) + 1;
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(offset)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, expectedLine);
    }
  });

  test('Resolves scalar arguments after la routine direction phrase', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma fração es uma estrutura.',
      'Uma string es uma estrutura.',
      'La direita es uma fração igual la 1/4.',
      'La esquerda es uma string igual la "esquerda".',
      'para execute el programa: salir.',
      'para desloque un byte:',
      '  Desloque el byte para la direita 5 bits.',
      'para desloque un byte para la direita uns bits: salir.',
      'Un bit es uma unidade.',
      'Uma unidade es un número.',
      'Un número es uma estrutura.',
      'para exercite un byte:',
      '  Execute el programa.',
      '  Desloque el byte para la direita 5 bits.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const exactNameCallOffset = text.lastIndexOf('Execute el programa') + 3;
    const exactNameDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(exactNameCallOffset)
    );
    assert.ok(exactNameDefinition);
    assert.equal(exactNameDefinition.length, 1);
    assert.equal(exactNameDefinition[0].range.start.line, 4);

    const callOffset = text.lastIndexOf('Desloque el byte') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 7);
  });

  test('Resolves scalar arguments before la trailing routine direction phrase', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'para desloque un byte:',
      '  Desloque el byte 5 bits para la direita.',
      'para desloque un byte uns bits para la direita: salir.',
      'Un bit es uma unidade.',
      'Uma unidade es un número.',
      'Un número es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Desloque el byte') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 2);
  });

  test.skip('Splits routine arguments at contracted prepositions before la parameter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un número es uma estrutura.',
      'Un byte# es un número.',
      'para faça algo com uma string:',
      '  Atribua 1 para un byte#.',
      '  Insira "," para la string antes de el byte#.',
      'para insira uma string para uma segunda string antes de un byte#: salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const document = await vscode.workspace.openTextDocument(docUri);
    const callOffset = document.getText().indexOf('Insira') + 1;
    const definition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(callOffset)
    );
    assert.ok(definition);
    assert.equal(definition.length, 1);
    assert.equal(definition[0].range.start.line, 6);
  });

  test('Parses routine parameter lists around trailing and interleaved direction phrases', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma word es uma estrutura com',
      '  Un byte denominado byte inicial e',
      '  Un byte denominado byte final.',
      'Uma word de ordem inferior es uma word.',
      'Uma word de ordem superior es uma word.',
      'Un número es uma estrutura com',
      '  Un byte denominado primeiro byte,',
      '  Un byte denominado segundo byte,',
      '  Un byte denominado terceiro byte,',
      '  Un byte denominado quarto byte,',
      '  Uma word de ordem inferior sob el primeiro byte,',
      '  Uma word de ordem superior sob el terceiro byte.',
      'Uma unidade es un número.',
      'Un bit es uma unidade.',
      'Uns bits são umas unidades.',
      'Rotina para desloque para la direita uns bits em un byte;',
      'Rotina para desloque uns bits em un byte para la direita:',
      '  Intel $8B8D0C000000.',
      'Rotina para desloque un byte uns bits para la direita:',
      '  Intel $8B8D0C000000.',
      'Rotina para mova un byte para la esquerda uns bits:',
      '  Intel $8B8D0C000000.',
      'Rotina para efetue el deslocamento de uns bits para la esquerda em un byte:',
      '  Intel $8B8D0C000000.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const shiftRoutines = symbols.filter(symbol => symbol.name === 'desloque');
    assert.deepEqual(
      shiftRoutines.map(symbol => symbol.detail),
      ['rotina bits bits byte byte', 'rotina byte byte bits bits']
    );
    const directionalRoutine = symbols.find(symbol => symbol.name === 'mova');
    assert.equal(directionalRoutine?.detail, 'rotina byte byte bits bits');
    const interleavedDirectionRoutine = symbols.find(symbol =>
      symbol.name === 'efetue el deslocamento de'
    );
    assert.equal(interleavedDirectionRoutine?.detail, 'rotina bits bits byte byte');
  });

  test('Uses each indefinite article to start la routine parameter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un bipe es un byte.',
      'Un número es uma estrutura.',
      'Rotina para emita un bipe usando un número denominado bipe:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.ok(diagnostics.some(diagnostic =>
      diagnostic.message === 'Local variable "bipe" is already declared in this routine.'
    ));
    assert.ok(diagnostics.every(diagnostic =>
      !diagnostic.message.startsWith('Unknown routine parameter type ')
    ));
  });

  test('Ends la routine parameter type at any routine-name delimiter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura com 4 bytes.',
      'Uma word es uma estrutura com',
      '  Un byte denominado byte inicial e',
      '  Un byte denominado byte final.',
      'Uma word de ordem inferior es uma word.',
      'Uma word de ordem superior es uma word.',
      'Un número es uma estrutura com',
      '  Un byte denominado primeiro byte,',
      '  Un byte denominado segundo byte,',
      '  Un byte denominado terceiro byte,',
      '  Un byte denominado quarto byte,',
      '  Uma word de ordem inferior sob el primeiro byte,',
      '  Uma word de ordem superior sob el terceiro byte.',
      'Uma quantidade de bytes es uma estrutura.',
      'Rotina para preencha bytes com un byte começando sob un puntero por un quantidade de bytes:',
      '  Intel $8BBD0C000000.',
      '  Intel $8B3F.',
      '  Intel $8B8D10000000.',
      '  Intel $8B09.',
      '  Intel $8B8508000000.',
      '  Intel $8A00.',
      '  Intel $FC.',
      '  Intel $F3AA.',
      'Rotina para avance un byte limitando-el para un segundo byte e un terceiro byte:',
      '  Salir.',
      'Rotina para avance un número limitando-el para un segundo número e un terceiro número:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const routine = symbols.find(symbol => symbol.name === 'preencha bytes com');
    assert.equal(
      routine?.detail,
      'rotina byte byte puntero puntero quantidade de bytes quantidade de bytes'
    );
    assert.deepEqual(
      symbols.filter(symbol => symbol.name === 'avance').map(symbol => symbol.detail),
      [
        'rotina byte byte byte segundo byte byte terceiro byte',
        'rotina número número número segundo número número terceiro número'
      ]
    );
  });

  test('Keeps trailing routine-name phrases out of the final parameter type', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para arredonde un número para cima usando la potência de dois:',
      '  Intel $8B8D08000000.',
      'Rotina para atribua uma word para eax:',
      '  Intel $8B9D08000000.',
      '  Intel $0FBF03.',
      'Rotina para atribua un número para eax:',
      '  Intel $8B9D08000000.',
      '  Intel $8B03.',
      'Rotina para atribua un byte para eax:',
      '  Intel $8B9D08000000.',
      '  Intel $0FB603.',
      'Uma word es uma estrutura.',
      'Un número es uma estrutura.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const routines = symbols.filter(symbol =>
      ['arredonde', 'atribua'].includes(symbol.name)
    );
    assert.deepEqual(
      routines.map(symbol => symbol.detail),
      [
        'rotina número número',
        'rotina word word',
        'rotina número número',
        'rotina byte byte'
      ]
    );
  });

  test('Treats definite articles as trailing routine-header separators', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un trecho es uma string.',
      'para leia un trecho la partir da STDIN:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.deepEqual(diagnostics, []);
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const routine = symbols.find(symbol => symbol.name === 'leia');
    assert.equal(routine?.detail, 'trecho trecho');
  });

  test('Treats an indefinite article after la contraction as la new parameter', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para inclua un byte no final de uma string:',
      '  Salir.',
      'Un puntero es uma estrutura.',
      'Un caractere inicial es un puntero para un byte.',
      'Un caractere final es un puntero para un byte.',
      'Uma string es uma estrutura com',
      '  Un caractere inicial e',
      '  Un caractere final.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider',
      docUri
    );
    const routine = symbols.find(symbol => symbol.name === 'inclua');
    assert.equal(routine?.detail, 'rotina byte byte string string');
  });

  test('Resolves direct and nested structure field accesses as routine arguments', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un número es uma estrutura.',
      'Un endereço es uma estrutura com',
      '  Uma string denominada logradouro,',
      '  Un número denominado número da casa,',
      '  Un número denominado código postal.',
      'Uma pessoa es uma estrutura com',
      '  Uma string denominada nome,',
      '  Un endereço.',
      'O cliente es uma pessoa.',
      'Rotina para foo:',
      '  Bar el nome de el cliente.',
      '  Bar el logradouro de el endereço de el cliente.',
      'Rotina para bar uma string:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const directFieldOffset = text.indexOf('nome de el cliente') + 1;
    const directFieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(directFieldOffset)
    );
    assert.ok(directFieldDefinition);
    assert.equal(directFieldDefinition.length, 1);
    assert.equal(directFieldDefinition[0].range.start.line, 7);

    const nestedFieldOffset = text.indexOf('logradouro de el endereço') + 2;
    const nestedFieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(nestedFieldOffset)
    );
    assert.ok(nestedFieldDefinition);
    assert.equal(nestedFieldDefinition.length, 1);
    assert.equal(nestedFieldDefinition[0].range.start.line, 3);
  });

  test('Resolves field arguments after contractions with implicit definite articles', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Un par de números es uma estrutura com',
      '  Un número denominado número X e',
      '  Un número denominado número Y.',
      'Rotina para multiplique un par de números por un segundo par de números:',
      '  Multiplique el número X de el par de números por el número X de el segundo par de números.',
      '  Multiplique el número Y de el par de números por el número Y de el segundo par de números.',
      'Rotina para multiplique un número por un segundo número:',
      '  Intel $8B8508000000.',
      '  Intel $8B00.',
      '  Intel $8B9D0C000000.',
      '  Intel $F72B.',
      '  Intel $8B9D08000000.',
      '  Intel $8903.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    for (const fieldName of ['número X', 'número Y']) {
      const fieldOffset = text.indexOf(
        `${fieldName} de el segundo par de números`
      );
      const definition = await vscode.commands.executeCommand<vscode.Location[]>(
        'vscode.executeDefinitionProvider',
        docUri,
        document.positionAt(fieldOffset + 2)
      );
      assert.ok(definition);
      assert.equal(definition.length, 1);
      assert.equal(definition[0].range.start.line, fieldName === 'número X' ? 2 : 3);
    }
  });

  test('Resolves abbreviated nested fields and diagnoses ambiguous field names', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Uma string es uma estrutura.',
      'Un endereço es uma estrutura com',
      '  Un logradouro.',
      'Un logradouro es uma estrutura com',
      '  Uma string denominada tipo e',
      '  Uma string denominada nome.',
      'Uma pessoa es uma estrutura com',
      '  Uma string denominada nome,',
      '  Un endereço.',
      'La pessoa es uma pessoa.',
      'Rotina para faça algo:',
      '  Atribua "Rua" para el tipo de la pessoa.',
      '  Atribua "João" para el nome de la pessoa.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(
      diagnostics.filter(diagnostic =>
        diagnostic.message.startsWith('Ambiguous structure field access')
      ).length,
      1
    );
    assert.ok(
      diagnostics.some(diagnostic =>
        diagnostic.message === 'Ambiguous structure field access "nome".'
      )
    );
    assert.equal(
      diagnostics.find(diagnostic =>
        diagnostic.message === 'Ambiguous structure field access "nome".'
      )?.severity,
      vscode.DiagnosticSeverity.Hint
    );
    assert.ok(
      diagnostics.every(diagnostic =>
        !diagnostic.message.startsWith('Unknown structure field access')
      )
    );

    const document = await vscode.workspace.openTextDocument(docUri);
    const text = document.getText();
    const fieldOffset = text.indexOf('tipo de la pessoa') + 1;
    const fieldDefinition = await vscode.commands.executeCommand<vscode.Location[]>(
      'vscode.executeDefinitionProvider',
      docUri,
      document.positionAt(fieldOffset)
    );
    assert.ok(fieldDefinition);
    assert.equal(fieldDefinition.length, 1);
    assert.equal(fieldDefinition[0].range.start.line, 4);
  });

  test('Splits routine arguments after contractions with implicit definite articles', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un número es uma estrutura.',
      'Uma fração es uma estrutura com',
      '  Un número denominado numerador e',
      '  Un número denominado denominador.',
      'La fração es uma fração.',
      'O máximo divisor comum es un número.',
      'Rotina para faça algo:',
      '  Divida el numerador de la fração por el máximo divisor comum.',
      '  Divida el denominador de la fração por el máximo divisor comum.',
      'Rotina para divida un número por un segundo número:',
      '  salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Resolves hidden fields for linked-list types and derived lists', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Un puntero es uma estrutura.',
      'Uma lista es un puntero para uma lista estruturada.',
      'Uma lista estruturada es uma estrutura com',
      '  Uma lista denominada lista posterior e',
      '  Uma lista denominada lista anterior.',
      'Un número es uma estrutura.',
      'Uma coordenada es un número.',
      'Uma localização es uma estrutura com',
      '  Uma coordenada denominada coordenada X e',
      '  Uma coordenada denominada coordenada Y.',
      'Un vesrtice es uma lista com',
      '  Uma coordenada X,',
      '  Uma coordenada Y,',
      '  Uma localização sob la coordenada X.',
      'Un polígono es uma lista com uns vesrtices.',
      'Uma etiqueta es un número.',
      'Un fragmento es uma lista com uma etiqueta.',
      'Rotina para receba un vesrtice:',
      '  Salir.',
      'Rotina para receba uma localização:',
      '  Salir.',
      'Rotina para receba uma coordenada:',
      '  Salir.',
      'Rotina para receba un fragmento:',
      '  Salir.',
      'Rotina para receba un puntero:',
      '  Salir.',
      'Rotina para teste com un polígono, un vesrtice, un fragmento:',
      '  Receba el primeiro vesrtice de el polígono.',
      '  Receba la primeira vesrtice de el polígono.',
      '  Receba el último vesrtice de el polígono.',
      '  Receba la última vesrtice de el polígono.',
      '  Receba el próximo vesrtice de el vesrtice.',
      '  Receba el vesrtice anterior de el vesrtice.',
      '  Receba el vesrtice precedente de el vesrtice.',
      '  Receba la localização de el primeiro vesrtice de el polígono.',
      '  Receba la coordenada X de la localização de el primeiro vesrtice de el polígono.',
      '  Receba el fragmento anterior de el fragmento.',
      '  Receba el fragmento precedente de el fragmento.',
      '  Receba este polígono.'
    ].join('\n'));
    await diagnosticsUpdated;

    assert.deepEqual(vscode.languages.getDiagnostics(docUri), []);
  });

  test('Diagnoses missing boolean conditions and nested conditional blocks', async () => {
    await activate(docUri);
    const diagnosticsUpdated = waitForDiagnosticsUpdate(docUri);
    await setTestContent([
      'Rotina para foo:',
      '  Se inexistente,',
      '    Se tambesm inexistente,',
      '      Bar;',
      '    Salir.',
      'Rotina para bar:',
      '  Salir.'
    ].join('\n'));
    await diagnosticsUpdated;

    const diagnostics = vscode.languages.getDiagnostics(docUri);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'No boolean function found for condition "inexistente".'
    ).length, 1);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'No boolean function found for condition "tambesm inexistente".'
    ).length, 0);
    assert.equal(diagnostics.filter(diagnostic =>
      diagnostic.message === 'Conditional blocks cannot be nested.'
    ).length, 1);
  });
});
