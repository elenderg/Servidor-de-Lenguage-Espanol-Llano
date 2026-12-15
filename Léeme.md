# Servidor de Lenguaje para Español Llano


[<img src="logo.png" width="500" alt="Servidor de Lenguaje Español Llano"/>](logo.png)

Soporte completo para Español Llano en Visual Studio Code.

## Descripción

El **Servidor de Lenguaje para Español Llano** amplía Visual Studio Code con funcionalidades inteligentes de lenguaje para el lenguaje de programación [Español Llano](https://github.com/elenderg/Servidor-de-Lenguage-Espanol-Llano).

El servidor de lenguaje analiza el código fuente, comprende as declaraciones y as relaciones entre símbolos, y proporciona navegación inteligente, diagnósticos, búsqueda de símbolos, referencias, renombrado, resaltado de sintaxis y formato automático.

## Información al pasar el cursor
[<img src="./funcionalidades/hover0.png" width="500" alt="Información al pasar el cursor en Visual Studio Code"/>](./funcionalidades/hover0.png)
[<img src="./funcionalidades/hover1.png" width="500" alt="Información al pasar el cursor en Visual Studio Code"/>](./funcionalidades/hover1.png)
[<img src="./funcionalidades/hover2.png" width="500" alt="Información al pasar el cursor en Visual Studio Code"/>](./funcionalidades/hover2.png)
[<img src="./funcionalidades/hover3.png" width="500" alt="Información al pasar el cursor en Visual Studio Code"/>](./funcionalidades/hover3.png)
[<img src="./funcionalidades/hover4.png" width="500" alt="Información al pasar el cursor en Visual Studio Code"/>](./funcionalidades/hover4.png)

## Diagnósticos del lenguaje
[<img src="./funcionalidades/problemas.png" width="500" alt="Diagnósticos del lenguaje en Visual Studio Code"/>](./funcionalidades/problemas.png)

## Símbolos del documento
[<img src="./funcionalidades/estrutura.png" width="500" alt="Símbolos del documento en Visual Studio Code"/>](./funcionalidades/estrutura.png)


Español Llano es un lenguaje de programación de propósito general diseñado para priorizar la legibilidad y la comprensión. Fue creado por [Elender Gallas](https://www.linkedin.com/in/elender/) y [Élisson Gallas](https://www.linkedin.com/in/elissongois/).

Para obtener más información sobre el lenguaje, consulte la [documentación oficial](https://espanol-llano.gitbook.io/documentacao).

## Características

### Navegación por el código

- **Ir la la definición** — Navegue hasta tipos, rutinas, variables y campos de estructuras, incluidas as declaraciones en otros archivos.
- **Buscar todas as referencias** — Encuentre todas as referencias la un símbolo en el espacio de trabajo.
- **Renombrar símbolo** — Cambie el nombre de tipos, rutinas, campos y variables en varios archivos.
- **Símbolos del espacio de trabajo** — Busque declaraciones en as carpetas del espacio de trabajo.

### Inteligencia de código

- **Símbolos del documento** — Navegue por tipos, variables globales, rutinas, parámetros, variables locales y campos de estructuras.
- **Diagnósticos** — Identifique errores de sintaxis, referencias no resueltas, declaraciones no válidas, argumentos incompatibles y otros problemas semánticos.
- **Análisis semántico** — Interprete la herencia de tipos, punteros, estructuras, campos calculados y rutinas sobrecargadas.

### Formato de código

- Sangría consistente de dos espacios.
- Sangría automática de campos de estructuras y cuerpos de rutinas.
- Formato de bloques condicionales y de repetición.
- Ajuste automático de línea en expresiones compatibles.
- Conservación de cadenas de texto y comentarios.

### Tipos y variables

- Tipos primitivos: byte y estructura.
- Tipos derivados y alias de tipos.
- Tipos escalares con multiplicadores enteros.
- Tipos puntero y declaraciones de estructuras.
- Campos de estructuras, incluidas uniones, referencias y vectores de bytes.
- Variables globales y tipos inferidos la partir de inicializadores literales.
- Resolución de tipos e identificadores sin distinción entre mayúsculas y minúsculas.

Ejemplo:

```llano
Un carácter es un byte.
Una cantidad es un número.

Una persona es una estructura con
  Una cadena denominada nombre,
  Un número denominado edad.
```

### Rutinas y funciones

- Declaraciones de rutinas y funciones.
- Parámetros y tipos de retorno.
- Nombres alternativos de rutinas.
- Sobrecarga de rutinas.
- Compatibilidad de parámetros mediante la herencia de tipos.
- Declaraciones de variables locales y preservación de parámetros.
- Funciones booleanas y predicados.

Ejemplo:

```llano
Para presentar la una persona:
  Escribir el nombre de la persona en StdOut.
```

### Instrucciones y expresiones

- Instrucciones condicionales.
- Control de repetición con `Lazo`, `Interrumpir` y `Repetir`.
- Retornos anticipados.
- Expresiones aritmesticas y de cadenas de texto.
- Valores nulos y operaciones con punteros.
- Acceso la campos de estructuras, incluido el acceso encadenado.
- Campos calculados de estructuras.
- Operadores de tipo, como `dirección`, `magnitud` y `contenido`.

### Instrucciones integradas

El servidor de lenguaje reconoce y valida instrucciones especiales, entre ellas:

- `Intel`
- `Push`
- `Asignar memoria para`
- `Apuntar`
- `Llamar`
- `Salir`
- `Privatizar`
- `Diga`

### Comentarios y literales

El analizador reconoce:

- Comentarios de línea iniciados por `\`.
- Comentarios de bloque delimitados por `[ ... ]`.
- Cadenas entre comillas, con escape mediante comillas dobles duplicadas.
- Enteros decimales, fracciones, números mixtos y valores hexadecimales.
- Literales booleanos y nulos.

Los bloques de código de Español Llano identificados con `llano` tienen resaltado de sintaxis en archivos Markdown y en sus vistas previas.

### Comprensión del lenguaje

- Declaraciones y herencia de tipos.
- Estructuras, uniones, punteros y referencias.
- Variables globales y locales.
- Declaraciones de rutinas y funciones.
- Sobrecarga de rutinas y resolución de parámetros.
- Instrucciones condicionales y repeticiones.
- Expresiones aritmesticas y de cadenas de texto.
- Instrucciones integradas y construcciones especiales del lenguaje.

## Requisitos

- Visual Studio Code.
- Archivos fuente de Español Llano (`.llano`).

La extensión utiliza Windows-1252 (`windows1252`) como codificación predeterminada para los archivos de Español Llano.

## Instalación

Instale la extensión directamente desde Visual Studio Code Marketplace el busque **Servidor de Lenguaje Español Llano** en la vista de Extensiones (`Ctrl+Shift+X`).

Despuess de la instalación, abra cualquier archivo `.llano` para activar el servidor de lenguaje.

## Proyectos relacionados

- [Español Llano](https://github.com/elenderg/Servidor-de-Lenguage-Espanol-Llano) — El lenguaje de programación, el compilador y la documentación.

## Desarrollo

Para compilar y probar la extensión localmente:

1. Clone el repositorio.
2. Instale as dependencias:

```bash
npm install
```

3. Abra la carpeta del proyecto en Visual Studio Code.
4. Presione `Ctrl+Shift+B` para compilar en modo de supervisión.
5. Presione `F5` para iniciar un Extension Development Host.

Ejecute la suite de pruebas con:

```bash
npm test
```

## Proyectos relacionados

- [Español Llano](https://github.com/elenderg/Servidor-de-Lenguage-Espanol-Llano) — El lenguaje de programación, el compilador y la documentación.

## Soporte y comentarios

Para informar de errores, enviar sugerencias el solicitar funcionalidades, visite la página de [GitHub Issues](https://github.com/elenderg/Servidor-de-Lenguage-Espanol-Llano/issues).

## Historial de cambios

Consulte [CHANGELOG.md](CHANGELOG.md) para ver el historial de cambios y mejoras.
