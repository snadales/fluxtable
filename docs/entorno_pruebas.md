# Entorno de pruebas (fase 0)

En zbook, desde el worktree autorizado, ejecutar los comandos Node mediante `/home/snadales/fluxtable-run/nd`. El wrapper usa un contenedor Node 22 efímero y la caché de npm del usuario.

```bash
/home/snadales/fluxtable-run/nd 'npm ci'
/home/snadales/fluxtable-run/nd 'npm test'
/home/snadales/fluxtable-run/nd 'npx tsc --noEmit'
/home/snadales/fluxtable-run/nd 'npm run lint'
/home/snadales/fluxtable-run/nd 'npm run build'
/home/snadales/fluxtable-run/nd 'npm run test:e2e:install'
/home/snadales/fluxtable-run/nd 'npm run test:e2e'
```

## Integración de base de datos

`lib/auth/__tests__/pglite-db.ts` crea una base PostgreSQL en memoria por llamada a `createTestDb()`, con esquema derivado de Drizzle. Para probar el historial real de DDL, llamar `createTestDb({ migrations: true })`: usa el journal y las migraciones SQL de Drizzle. Cerrar `client` al terminar, incluso si falla la prueba. En pruebas de rutas, sustituir `@/db` con `vi.mock`, siguiendo las suites de vistas guardadas y permisos existentes. No se necesita servidor PostgreSQL ni un `.env`.

## Navegador y accesibilidad

La configuración Playwright está en `tests/e2e/playwright.config.ts`. Levanta automáticamente Next.js de desarrollo en `127.0.0.1:39166`, con una URL PostgreSQL que apunta a un socket inexistente para las pruebas de humo sin base de datos. El puerto debe estar libre. Las pruebas verifican la pantalla de acceso, navegación por teclado, accesibilidad WCAG y el rechazo de API sin sesión. PGlite cubre la integración de datos por separado.

`test:e2e:install` instala Chromium en `node_modules` para conservarlo entre ejecuciones del wrapper. En Debian 12 amd64, si faltan bibliotecas de Chromium, el instalador las descarga con APT y las extrae bajo `node_modules/.cache/fluxtable-chromium` sin privilegios ni cambios en la imagen o el host. La descarga utiliza los repositorios Debian de la imagen. En otras plataformas, instalar las dependencias de Chromium de Playwright correspondientes. `npm test` excluye los specs de navegador. Los resultados y trazas se generan en `test-results/` y se ignoran en Git.

Para añadir pruebas de flujos autenticados, preparar datos sintéticos y un backend aislado o interceptar las llamadas API en Playwright. Nunca apuntar a la app desplegada ni reutilizar sesiones reales.
