# Modelo de amenazas del rediseño UX (#64)

Base revisada en `94c6d6d`, según la auditoría aprobada del 21 de diciembre de 2026. Este documento guía las fases 1–6.

## Activos y límites de confianza

- Registros, campos, vistas, adjuntos, copias de seguridad, auditoría y miembros de cada workspace.
- Dashboards, consultas y fuentes BI locales y externas (Odoo, Voz, Pimcore).
- Sesiones, tokens API, enlaces públicos y caché/borradores del navegador.
- Cloudflare Access define el perímetro; la aplicación valida sesión o token y aplica permisos por recurso. Los datos que llegan del navegador, sus filtros, identificadores, cabeceras y configuraciones se consideran no confiables.
- Los enlaces públicos cruzan el límite de autenticación. Cada enlace concede lectura de una proyección explícita de un recurso.

## Autorización de workspace

| Acción | owner | admin | editor | viewer |
| --- | --- | --- | --- | --- |
| Leer y exportar CSV | Sí | Sí | Sí | Sí |
| Editar y borrar registros | Sí | Sí | Sí | — |
| Crear y editar campos | Sí | Sí | Sí | — |
| Borrar campos | Sí | Sí | — | — |
| Gestionar vistas compartidas y publicar enlaces con sesión humana | Sí | Sí | Sí | — |
| Guardar vistas personales con sesión humana | Sí | Sí | Sí | Sí |
| Webhooks | Sí | Sí | — | — |
| Gestionar miembros | Sí | Sí, salvo owner | — | — |
| Papelera | Sí | Sí | Su workspace | — |
| Auditoría, crear/borrar tablas y snapshots | Sí | Sí | — | — |

Los roles globales (`users.role`), de workspace (`workspace_members.role`) y de compartir dashboard (`dashboard_shares.role`) tienen ámbitos distintos. Las pruebas deben cubrir pertenencia al recurso y matriz de rol × acción, incluidos tokens API y usuarios invitados. Responder 404 para recursos ajenos, respetando los contratos de autenticación y autorización aprobados.

## Inventario de amenazas previo a la fase 1

| Superficie (bajo `app/api/`) | Amenaza y control pendiente |
| --- | --- |
| `database/workspaces/[id]/members` | Escalada de privilegios y enumeración de correos; exigir administración del workspace y proteger owner. |
| `database/workspaces`, `database/bases`, `database/tables` y `[tableId]` | Acceso transversal; acotar lectura y mutación por membresía y rol. |
| `database/fields`, `database/rows`, `database/views`, `database/snapshots`, `database/webhooks` | Verificar todas las rutas por tabla, acciones destructivas y conversión en transacción; bloquear dependencias y probar restauración. Webhooks solo administración, con destinos permitidos para evitar SSRF. |
| `v1/audit-logs`, `v1/trash` | Datos globales y restauraciones ajenas; filtrar y autorizar por workspace. |
| `v1/attachments/[id]`, `v1/attachments/upload` | Lectura/subida ajena, enumeración y XSS; validar pertenencia, MIME real, descarga salvo raster, `private, no-store`. |
| `comments`, `comments/[id]` | Suplantación del autor y edición/borrado ajenos; derivar identidad de la sesión y comprobar autoría/rol. |
| `bi/query`, `admin/bi/sync-views`, `bi/alerts/evaluate` | Consultas arbitrarias y administración expuesta; verificar rol y origen de la configuración. Una subconsulta solo se ejecuta si está guardada en la tarjeta, cumple la lista de lo permitido y lee vistas del workspace del dashboard; guardarla exige superadmin. La forma de la configuración y el workspace del origen se comprueban al guardar y al ejecutar, también en alertas; tope de 10 000 filas por subconsulta (#191). |
| `v1/calendar/ical` | Feed fuera del perímetro; prever enlaces revocables `kind=ical`. |

## Amenazas y controles de las fases 2–6

| Amenaza | Control y prueba de aceptación |
| --- | --- |
| Redirección abierta y acceso directo por ID | Validar sesión en `/t` y `/d`; validar `next` relativo, rechazar `//` y URL externas; IDs ajenos producen 404. |
| Vistas compartidas modificadas en paralelo | Guardado explícito, control de versión y 409; migrar config v0/v1 y conservar vistas existentes. |
| Exposición por enlace público | `public_links` con token aleatorio ≥128 bits, hash SHA-256, revocación/expiración inmediata sin caché. Solo GET bajo `/api/public/*`; pruebas de token revocado, expirado, inválido y métodos de escritura. |
| Exposición de campos ocultos, filtros o CSV | Proyección única del servidor para JSON, búsqueda y CSV; límites de filas y tasa, paridad de filtros. Advertir que las fórmulas pueden revelar campos ocultos. |
| Filtración de adjuntos | URLs HMAC de hasta 10 minutos ligadas a registro y campo visible; HTML/SVG nunca inline; respetar opciones de enlace. |
| Exposición BI externa | Cargar configuración por tarjeta desde el servidor, comprobar pertenencia al dashboard, prohibir `rawSql`; la implementación pública actual admite únicamente `local_baserow` y limita filas. |
| Fuga de tokens y rastreo | `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, evitar tokens en logs, tasa por token. |
| Caché PWA con datos privados | Solo shell estático en service worker; `/api/*` y `/p/*` siempre por red; al cerrar sesión limpiar Cache Storage y borradores; comprobar en iOS y iPadOS. |

El cierre del #65 y las fases 1–6 implementan los controles anteriores para el acceso privado y la publicación de tablas y dashboards. El feed iCal queda privado con sesión o token API de lectura de la tabla. La clase `ical` está prevista en el esquema de enlaces, con publicación pendiente.

La configuración de Cloudflare, los orígenes públicos y los secretos de adjuntos se describen en [Enlaces públicos](enlaces_publicos.md#preparación-de-infraestructura-por-el-dueño). Para el estado de validación y pruebas, véanse [el entorno de pruebas](entorno_pruebas.md) y [el historial de cambios](../changeLog.md).
