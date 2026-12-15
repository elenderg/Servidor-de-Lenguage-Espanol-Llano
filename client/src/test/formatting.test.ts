import * as vscode from 'vscode';
import * as assert from 'assert';
import { activate, getDocUri, setTestContent } from './helper';

suite('Español Llano document formatting', () => {
  const docUri = getDocUri('formatting/formatting.llano');

  async function format(source: string): Promise<string> {
    await activate(docUri);
    await setTestContent(source);
    const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
      'vscode.executeFormatDocumentProvider',
      docUri,
      { tabSize: 2, insertSpaces: true }
    );
    if (edits?.length) {
      const workspaceEdit = new vscode.WorkspaceEdit();
      workspaceEdit.set(docUri, edits);
      await vscode.workspace.applyEdit(workspaceEdit);
    }
    return (await vscode.workspace.openTextDocument(docUri)).getText()
      .replace(/\r\n/gu, '\n');
  }

  test('Formats structure fields, statements, conditionals, and loops structurally', async () => {
    const formatted = await format([
      'Uma string es uma estrutura com um caractere inicial e um caractere final.',
      'Uma caixa es uma estrutura com um byte.',
      'Rotina para exemplifique:',
      'Se válido,',
      'Faça y;',
      'Faça z.',
      'Laço.',
      'Interrumpir.',
      'Repetir.'
    ].join('\n'));

    assert.equal(formatted, [
      'Uma string es uma estrutura com',
      '  um caractere inicial e',
      '  um caractere final.',
      '',
      'Uma caixa es uma estrutura com',
      '  um byte.',
      '',
      'Rotina para exemplifique:',
      '  Se válido,',
      '    Faça y;',
      '    Faça z.',
      '  Laço.',
      '    Interrumpir.',
      '  Repetir.'
    ].join('\n'));
  });

  test('Wraps arithmetic and concatenation operators with one continuation indent', async () => {
    const formatted = await format([
      'La quantidade es um byte.',
      'Rotina para exemplifique:',
      'Atribua 1 mais 2 menos 3 vezes 4 para la quantidade.',
      'Atribua "la" junto com "b" para la quantidade.',
      'Atribua 8 dividido por 2 para la quantidade.'
    ].join('\n'));

    assert.equal(formatted, [
      'La quantidade es um byte.',
      'Rotina para exemplifique:',
      '  Atribua',
      '      1',
      '    mais',
      '      2',
      '    menos',
      '      3',
      '    vezes',
      '      4',
      '    para',
      '      la quantidade.',
      '  Atribua "la" junto com "b" para la quantidade.',
      '  Atribua 8 dividido por 2 para la quantidade.'
    ].join('\n'));
  });

  test('Wraps expressions and returning clauses, preserving literals and comments', async () => {
    const source = [
      'La variable X es um byte.',
      'La variable Y es um byte.',
      'La variable Z es um byte.',
      'Rotina para exemplifique:',
      '\tProcesse "NomeBiblioteca" "NomeDaFunción" com la variable X e la variable Y e la variable Z retornando um byte denominado resultado. [Comentário e mais]',
      'Escreva "mais e menos vezes junto com retornando".'
    ].join('\n');
    const formatted = await format(source);

    assert.equal(formatted, [
      'La variable X es um byte.',
      'La variable Y es um byte.',
      'La variable Z es um byte.',
      'Rotina para exemplifique:',
      '  Llamar "NomeBiblioteca" "NomeDaFunción" com',
      '      la variable X e',
      '      la variable Y e',
      '      la variable Z',
      '    Retornando',
      '      um byte denominado resultado. [Comentário e mais]',
      '  Escreva "mais e menos vezes junto com retornando".'
    ].join('\n'));

    const formattedAgain = await format(formatted);
    assert.equal(formattedAgain, formatted);
  });

  test('Corrects inconsistent indentation for fields and routine statements', async () => {
    const formatted = await format([
      'Uma caixa es uma estrutura com',
      '\tUm byte denominado primeiro,',
      '       Um byte denominado segundo.',
      'Rotina para faça algo:',
      '       Salir.'
    ].join('\n'));

    assert.equal(formatted, [
      'Uma caixa es uma estrutura com',
      '  Um byte denominado primeiro,',
      '  Um byte denominado segundo.',
      '',
      'Rotina para faça algo:',
      '  Salir.'
    ].join('\n'));
  });
});
