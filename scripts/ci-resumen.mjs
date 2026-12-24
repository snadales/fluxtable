// Escribe en el resumen de la CI cuántas pruebas corrieron por nivel (QA-01).
import { appendFileSync, readFileSync } from 'node:fs';

const [tipo, ruta] = process.argv.slice(2);
const datos = JSON.parse(readFileSync(ruta, 'utf8'));
let filas;

if (tipo === 'e2e') {
  const { expected = 0, unexpected = 0, flaky = 0, skipped = 0 } = datos.stats;
  filas = [['e2e', expected + unexpected + flaky, skipped]];
} else {
  const niveles = { unitarias: [0, 0], integración: [0, 0] };
  for (const archivo of datos.testResults) {
    const integracion = /\.integration\.test\./.test(archivo.name)
      || /pglite-db|createTestDb/.test(readFileSync(archivo.name, 'utf8'));
    const nivel = niveles[integracion ? 'integración' : 'unitarias'];
    for (const { status } of archivo.assertionResults) {
      nivel[status === 'passed' || status === 'failed' ? 0 : 1] += 1;
    }
  }
  filas = Object.entries(niveles).map(([nombre, [corridas, omitidas]]) => [nombre, corridas, omitidas]);
}

const tabla = ['| Nivel | Corridas | Omitidas |', '|---|---|---|', ...filas.map(f => `| ${f.join(' | ')} |`)].join('\n');
console.log(tabla);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${tabla}\n`);
