# FluxTable — instrucciones comunes para agentes

## Trabajo y seguridad

- Aplicación Next.js (App Router), TypeScript estricto, PostgreSQL/Drizzle y Vitest.
- Trabajar en ramas `ai/*` y worktrees bajo `~/Dev/07_Worktrees/`. Sincronizar con `origin/main` antes de cada fase y respetar los cambios ajenos.
- Cada fase requiere autorización del dueño. No hacer push, despliegues ni modificar `~/docker/fluxtable` o contenedores en ejecución sin autorización expresa.
- Antes de mover, archivar o eliminar un worktree, revisar estado y ramas, respaldar cambios y obtener el OK del dueño.
- En zbook ejecutar Node exclusivamente con `/home/snadales/fluxtable-run/nd '<comando>'` desde el worktree (seleccionar `WT` si corresponde a otro worktree). No usar bases ni credenciales reales en pruebas.
- Nunca escribir secretos en archivos. Usar variables de entorno e inyección de secretos. No registrar credenciales ni tokens.
- Documentos en `docs/`, scripts en `scripts/`, pruebas de navegador en `tests/e2e/`. Mantener en raíz solo los puntos de entrada y la configuración del proyecto, incluidos estos archivos de instrucciones.
- Cambios de esquema en `db/schema.ts`; generar migraciones con `npm run db:generate`, revisar SQL y metadatos y probar sobre datos existentes. No aplicar migraciones a producción desde pruebas.
- Textos de interfaz en español. Mantener las API y compatibilidad de datos existentes salvo cambio aprobado.
- Commits pequeños en español con formato convencional, referencia `snadales/fluxtable#<issue>` y coautoría del agente cuando corresponda.

## Verificación

- Instalar con `npm ci`; ejecutar `npm test`, `npx tsc --noEmit`, `npm run lint` y `npm run build` mediante el wrapper anterior.
- Añadir pruebas Vitest para la lógica y los contratos de API. Reutilizar `lib/auth/__tests__/pglite-db.ts` para integración con PostgreSQL en memoria; cerrar el cliente al finalizar. Probar también las migraciones reales cuando cambie el esquema.
- Ejecutar `npm run test:e2e:install` y `npm run test:e2e` para las pruebas de navegador. Consultar `docs/entorno_pruebas.md` para aislamiento y accesibilidad.

## Rediseño UX (épica #64)

- Respetar el diseño aprobado en `/home/snadales/fluxtable-run/design.md` (la auditoría prevalece sobre la versión v3). Consultar `docs/modelo_amenazas_ux.md` antes de tocar autorización, publicación o PWA.
- Roles de workspace: owner > admin > editor > viewer. Editor puede editar registros, campos y vistas compartidas, pero no borrar campos ni crear webhooks. Viewer lee/exporta y puede guardar vistas personales, pero no publica enlaces. Mantener separados los roles globales y de dashboards.
- Vistas guardadas compartidas por defecto; borrador local, guardado explícito y vistas personales opcionales. Rutas persistentes `/t/<tableId>/v/<viewId>`, `/d/<dashboardId>`, `/p/<token>` y `/p/d/<token>`; conservar enlaces antiguos mediante redirección cuando corresponda. `next` solo relativo y seguro.
- Enlaces públicos de solo lectura en `public_links`, con hash SHA-256 del token, expiración opcional y revocación inmediata. Proyectar campos visibles, exportación CSV y adjuntos controlados por enlace. Dashboards con configuración de tarjetas cargada en servidor y fuentes externas habilitadas explícitamente.
- Porcentaje como `number` con `options.format='percent'`, escala 0–100 (45 = 45 %), sin transformar los datos existentes.
- PWA adaptativa para iPhone/iPad: cachear solo el shell estático; APIs y páginas públicas siempre por red; limpiar cachés y borradores al cerrar sesión.
