const assert = require('node:assert/strict');
const test = require('node:test');
const { formatDocument } = require('../out/documentFormatter');

test('preserves instructions before conditionals and separates top-level blocks', () => {
  const source = [
    'Un tipo estruturado es uma estrutura com',
    '  32 bytes,',
    '  Un campo denominado primeiro campo,',
    '\tUm segundo campo e',
    '\tUm terceiro campo sob el campo.',
    'Uma escolha es uma estrutura com un byte ou un número.',
    'La variable global es uma lista com',
    '  Uma string e',
    '\tUm número.',
    'Rotina para faça algo:',
    '  Intel $90.',
    '  Se válido, salir.',
    '  Intel $91.',
    'Función para determine se algo es verdadeiro:',
    '  Diga sim.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.equal(formatted, [
    'Un tipo estruturado es uma estrutura com',
    '  32 bytes,',
    '  Un campo denominado primeiro campo,',
    '  Un segundo campo e',
    '  Un terceiro campo sob el campo.',
    '',
    'Uma escolha es uma estrutura com',
    '  un byte ou',
    '  un número.',
    '',
    'La variable global es uma lista com',
    '  Uma string e',
    '  Un número.',
    '',
    'Rotina para faça algo:',
    '  Intel $90.',
    '  Se válido,',
    '    Salir.',
    '  Intel $91.',
    '',
    'Función para determine se algo es verdadeiro:',
    '  Diga sim.'
  ].join('\r\n'));
  assert.equal(formatDocument(formatted), formatted);
});

test('capitalizes conditional statements and wraps argument lists before the first argument', () => {
  const source = [
    'Un número es uma estrutura.',
    'para faça outra coisa com un primeiro número e un segundo número e un terceiro número e un quarto número:',
    '  Se válido, salir.',
    'para faça algo com un primeiro número e un segundo número e un terceiro número e un quarto número:',
    '  Faça outra coisa com el primeiro número e el segundo número e el terceiro número e el quarto número.',
    'Rotina para processem cinco números:',
    '  Llamar "lib.dll" "func" com 1 e 2 e 3 e 4 e 5.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.ok(formatted.includes([
    'Faça outra coisa com',
    '      el primeiro número e',
    '      el segundo número e',
    '      el terceiro número e',
    '      el quarto número.'
  ].join('\r\n')));
  assert.ok(formatted.includes([
    'Llamar "lib.dll" "func" com',
    '      1 e',
    '      2 e',
    '      3 e',
    '      4 e',
    '      5.'
  ].join('\r\n')));
  assert.ok(formatted.includes('  Se válido,\r\n    Salir.'));
  assert.equal(formatDocument(formatted), formatted);
});

test('keeps short arguments separated by la routine preposition on one line', () => {
  const source = [
    'Rotina para mova uma linha reta para la direita uns twips:',
    '  Mova la linha reta usando os twips e 0.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.ok(formatted.includes('  Mova la linha reta usando os twips e 0.'), formatted);
  assert.equal(formatDocument(formatted), formatted);
});

test('wraps statements above four arguments or column 80 and rejoins shorter input', () => {
  const source = [
    'Un número es uma estrutura.',
    'Un deslocamento vertical es un número.',
    'para faça algo com un primeiro número e un segundo número e un terceiro número e un quarto número:',
    '  salir.',
    'para faça outra coisa com un primeiro número e un segundo número e un terceiro número e un quarto número e un quinto número:',
    '  salir.',
    'para adicione un deslocamento vertical para un segundo deslocamento vertical:',
    '  salir.',
    'para subtraia un deslocamento vertical desde un segundo deslocamento vertical:',
    '  salir.',
    'Rotina para teste:',
    '  Faça algo com',
    '    1 e',
    '    2 e',
    '    3 e',
    '    4.',
    '  Faça outra coisa com 1 e 2 e 3 e 4 e 5.',
    '  Adicione el deslocamento vertical inferior mais el superior deslocamento vertical dividido por 2 para el deslocamento vertical.',
    '  Subtraia el deslocamento vertical inferior mais el deslocamento vertical superior dividido por 2 desde el deslocamento vertical.',
    '  Atribua ',
    '    el número para',
    '    el byte.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.ok(formatted.includes('  Faça algo com 1 e 2 e 3 e 4.'), formatted);
  assert.ok(formatted.includes([
    '  Faça outra coisa com',
    '      1 e',
    '      2 e',
    '      3 e',
    '      4 e',
    '      5.'
  ].join('\r\n')), formatted);
  assert.ok(formatted.includes([
    '  Adicione',
    '      el deslocamento vertical inferior',
    '    mais',
    '      el superior deslocamento vertical',
    '    dividido por',
    '      2',
    '    para',
    '      el deslocamento vertical.'
  ].join('\r\n')), formatted);
  assert.ok(formatted.includes([
    '  Subtraia',
    '      el deslocamento vertical inferior',
    '    mais',
    '      el deslocamento vertical superior',
    '    dividido por',
    '      2',
    '    desde',
    '      el deslocamento vertical.'
  ].join('\r\n')), formatted);
  assert.ok(formatted.includes('  Atribua el número para el byte.'), formatted);
  assert.equal(formatDocument(formatted), formatted);
});

test('wraps la two-argument statement only when its end column exceeds 80', () => {
  const prefix = 'Atribua "';
  const suffix = '" para el byte.';
  const makeSource = endColumn => {
    const literalLength = endColumn - 2 - prefix.length - suffix.length;
    const statement = `${prefix}${'x'.repeat(literalLength)}${suffix}`;
    return [
      'Rotina para teste:',
      `  ${statement}`
    ].join('\r\n');
  };
  const atLimit = formatDocument(makeSource(80));
  const beyondLimit = formatDocument(makeSource(81));

  assert.ok(
    atLimit.includes(`  ${prefix}${'x'.repeat(80 - 2 - prefix.length - suffix.length)}${suffix}`),
    atLimit
  );
  assert.ok(beyondLimit.includes([
    '  Atribua',
    `      "${'x'.repeat(81 - 2 - prefix.length - suffix.length)}"`,
    '    para',
    '      el byte.'
  ].join('\r\n')), beyondLimit);
});

test('keeps wrapped statement lines within the absolute column limit', () => {
  const longOperand = `el ${Array(14).fill('número').join(' ')}`;
  const source = [
    'Rotina para teste:',
    `  Atribua ${longOperand} para el byte.`
  ].join('\r\n');
  const formatted = formatDocument(source);

  assert.ok(formatted.split(/\r?\n/u).every(line => line.length <= 80), formatted);
});

test('does not wrap within words containing formatter word characters', () => {
  for (const character of ['-', '/', '&', '#', '@', "'", '£', '€', '1']) {
    const word = `alfa${character}${'beta'.repeat(20)}`;
    const source = `Rotina para teste:\r\n  Diga ${word} agora.`;
    const formatted = formatDocument(source);

    assert.ok(
      formatted.includes(word),
      `Expected ${JSON.stringify(character)} to remain within the word: ${formatted}`
    );
  }
});

test('keeps string literals joined to following concatenation operators', () => {
  const source = [
    'Rotina para acrescente uma string para uma segunda string:',
    '  Salir.',
    'Rotina para teste:',
    '  Acrescente "~Finalize un " junto com el nome de el tipo para la string do cabeçalho de la rotina.'
  ].join('\r\n');
  const formatted = formatDocument(source);

  assert.ok(
    formatted.includes('      "~Finalize un " junto com'),
    formatted
  );
  assert.ok(
    formatted.includes('"~Finalize un "'),
    formatted
  );
});

test('does not insert line breaks inside literals, qualifiers, or comments', () => {
  const qualifier = Array(18).fill('qualificador').join(' ');
  const literal = Array(18).fill('literal').join(' ');
  const blockComment = Array(18).fill('comentario').join(' ');
  const lineComment = Array(18).fill('comentario').join(' ');
  const sources = [
    {
      source: `Rotina para teste:\r\n  Atribua (${qualifier}) para el valor.`,
      protectedText: `(${qualifier})`
    },
    {
      source: `Rotina para teste:\r\n  Atribua "${literal}" para el valor.`,
      protectedText: `"${literal}"`
    },
    {
      source: `Rotina para teste:\r\n  Atribua un valor [${blockComment}] para el valor.`,
      protectedText: `[${blockComment}]`
    },
    {
      source: `Rotina para teste:\r\n  Atribua un valor \\ ${lineComment}\r\n  Faça algo.`,
      protectedText: `\\ ${lineComment}`
    }
  ];

  for (const { source, protectedText } of sources) {
    assert.ok(
      formatDocument(source).includes(protectedText),
      `Expected protected text to remain on one line: ${protectedText}`
    );
  }
});

test('adds one continuation level for statements containing separators and operators', () => {
  const sources = [
    [
      'Un número es uma estrutura.',
      'para faça algo com un número usando un segundo número para un terceiro número retornando un quarto número:',
      '  salir.',
      'Rotina para teste:',
      '  Faça algo com el número usando el segundo número para el terceiro número retornando el quarto número.'
    ].join('\r\n'),
    [
      'Un número es uma estrutura.',
      'para adicione un número para un segundo número:',
      '  salir.',
      'Rotina para teste:',
      '  Adicione el número mais el segundo número vezes el terceiro número dividido por el quarto número para el quinto número.'
    ].join('\r\n')
  ];

  const first = formatDocument(sources[0]);
  const second = formatDocument(sources[1]);
  assert.ok(first.includes([
    '  Faça algo com',
    '      el número',
    '    usando',
    '      el segundo número',
    '    para',
    '      el terceiro número',
    '    retornando',
    '      el quarto número.'
  ].join('\r\n')), first);
  assert.ok(second.includes([
    '  Adicione',
    '      el número',
    '    mais',
    '      el segundo número',
    '    vezes',
    '      el terceiro número',
    '    dividido por el',
    '      quarto número',
    '    para',
    '      el quinto número.'
  ].join('\r\n')), second);
  assert.equal(formatDocument(first), first);
  assert.equal(formatDocument(second), second);
});

test('preserves block comments after statements inside conditionals', () => {
  const source = [
    'Rotina para desmanche algumas mensagens:',
    '  Laço.',
    '  Llamar "user32.dll" "PeekMessageA" com',
    '  \\ Despacha mensagens de entrada não enfileiradas,',
    '    O endereçamento de una MSG [lpMsg]',
    '    e 0 [hWnd]',
    '    e 0 [wMsgFilterMin]',
    '    e 0 [wMsgFilterMax]',
    '    e 1 [wRemoveMsg = PM_REMOVE]',
    '  retornando un número.',
    '  Se el número for 0, salir.',
    '  Se el número for 15,',
    '    Llamar "user32.dll" "ValidateRect" com',
    '  \\ Valida la área do cliente dentro de un retângulo.',
    '      La janela principal do programa [hWnd]',
    '      e 0.  [*lpRect]',
    '  Repetir.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.ok(formatted.includes('[*lpRect]'));
  assert.match(
    formatted,
    /La janela principal do programa \[hWnd\] e\r?\n\s+0\. \[\*lpRect\]/u
  );
  assert.ok(formatted.includes([
    '    O endereçamento de una MSG [lpMsg] e',
    '    0 [hWnd] e',
    '    0 [wMsgFilterMin] e',
    '    0 [wMsgFilterMax] e',
    '    1 [wRemoveMsg = PM_REMOVE]'
  ].join('\r\n')), formatted);
  assert.ok(formatted.includes('      Retornando\r\n        un número.'));
  assert.ok(formatted.includes('\\ Valida la área do cliente dentro de un retângulo.'));
  assert.doesNotMatch(formatted, /^\s*\]\s*$/mu);
  assert.equal(formatDocument(formatted), formatted);
});

test('moves argument conjunctions before trailing line comments', () => {
  const source = [
    'Rotina para faça algo:',
    '  Adicione',
    '    1 \\ comentário',
    '\te 2 \\ outro comentário',
    '\te 3.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.match(
    formatted,
    /Adicione\r?\n\s+1 e \\ comentário\r?\n\s+2 e \\ outro comentário\r?\n\s+3\./u
  );
  assert.equal(formatDocument(formatted), formatted);
});

test('preserves loop depth after conditional Repetir and assumes an implicit loop', () => {
  const source = [
    'Rotina para mova un percorredor:',
    '  [Laço.]',
    '    Avance el percorredor.',
    '    Se válido, salir.',
    '    Se válido, repetir.',
    '    Avance el percorredor.',
    '  Repetir.'
  ].join('\r\n');

  const formatted = formatDocument(source);
  assert.ok(formatted.includes([
    '  [Laço.]',
    '    Avance el percorredor.',
    '    Se válido,',
    '      Salir.',
    '    Se válido,',
    '      Repetir.',
    '    Avance el percorredor.',
    '  Repetir.'
  ].join('\r\n')), formatted);
  assert.equal(formatDocument(formatted), formatted);
});
