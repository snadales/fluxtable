# Enlaces públicos de tablas y dashboards

## Publicación de vistas

[Guarda una vista compartida](fase_2_3_rutas_y_vistas.md#guardar-y-recuperar-una-vista) y abre **Enlaces públicos** en el menú de su pestaña. La publicación, la consulta de enlaces activos, la regeneración y la revocación requieren, con sesión, rol de workspace editor, admin u owner (un rol global o de dashboard por sí solo no concede este permiso) o, con token de API, permiso de escritura (`mode: read_write`) sobre la tabla de la vista en su mismo workspace. Las vistas personales y los borradores locales quedan fuera.

Comprueba columnas, filtros, fórmulas, búsqueda y adjuntos antes de crear un enlace. Cualquiera con la URL verá los cambios guardados en la vista y los registros que cumplan sus filtros. Las fórmulas y las columnas calculadas pueden mostrar valores derivados de información privada. El enlace nunca incorpora columnas nuevas automáticamente. Al ocultar una columna en la vista deja de publicarse. Al volver a mostrarla se publica de nuevo si se incluyó al crear el enlace.

Copia la URL al crearla. El servidor solo conserva la huella SHA-256. **Regenerar** reemplaza la URL, invalida las firmas de descarga anteriores y mantiene la caducidad, los permisos y los contadores. **Revocar** bloquea las consultas siguientes. Los datos que alguien ya haya descargado o tenga en pantalla no pueden recuperarse.

## Automatización con token de API

Un token de API con `mode: read_write` puede crear, listar, regenerar y revocar enlaces con `Authorization: Bearer <token>` en `/api/database/views/<viewId>/public` (vistas) y `/api/bi/dashboards/<id>/public` (dashboards). Reglas:

- Vistas: el token debe pertenecer al workspace de la tabla y tener acceso a ella (`tables: 'all'` o una lista que la incluya). Un token de solo lectura, de otro workspace o sin acceso a la tabla recibe 403.
- Dashboards: las tarjetas pueden mezclar tablas, así que el token debe ser de escritura, del mismo workspace y con `tables: 'all'`. En otro caso, 403.
- La URL pública solo se devuelve al crear o regenerar. El listado nunca incluye el token ni su huella, y un token no puede recuperar la URL de enlaces existentes.
- Los enlaces creados por token quedan con `created_by` nulo. Cada creación, regeneración y revocación se registra en `audit_logs` (acción `create`, `update` o `delete`, `record_id` = id del enlace, `actor_type` `user` o `api_token`, `actor_id`, usuario o token). Para vistas `table_id` es la tabla; para dashboards es el id del dashboard. La auditoría no contiene el token público ni su huella.

## Contrato de vistas

- En `/api/database/views/<viewId>/public`, GET lista las opciones y enlaces activos. POST acepta `fieldIds`, `hiddenFieldIds`, `allowExport`, `allowAttachments`, `showSearch`, `updatedAt` y `expiresInDays` (7, 30, 90 o nulo). POST con solo `linkId` regenera. DELETE con `linkId` revoca. La URL se devuelve en la respuesta de creación o regeneración.
- `/p/<token>` y `/api/public/views/<token>` solo permiten GET. Admite `q` para buscar en los datos publicados y `format=csv` en la API para descargarlos. El CSV incluye nombres de adjuntos. Las URLs de descarga se entregan en la página y en el JSON. Ambos orígenes públicos requieren acceso por red sin caché.
- Se examinan los primeros 5.000 registros activos por orden e identificador antes de filtrar, ordenar y buscar. Se indica el recorte en la página, en `truncated` y en `X-Results-Truncated` del CSV. Hay 50 registros por página y un máximo compartido de 120 solicitudes por minuto y enlace en PostgreSQL. Los contadores distinguen solicitudes y descargas de CSV o adjuntos.
- Las columnas marcadas en opciones como `sensitive`, `isSensitive` o `private` se excluyen. La aplicación no infiere sensibilidad por el nombre. La vista pública utiliza solo valores visibles al evaluar fórmulas. Las relaciones muestran texto. Para resolver una búsqueda o agregación dinámica debe estar visible la relación indicada por `relationFieldId`. Se usan `targetFieldId` o `fieldId` y, en agregaciones, `aggregation` o `rollupFunction` (SUM, COUNT o AVG). Solo se siguen relaciones registradas en el mismo workspace.
- Los tokens revocados, caducados o inexistentes, las vistas eliminadas y las configuraciones con filtros huérfanos devuelven 404. Los métodos de escritura en las rutas públicas devuelven 401.

## Dashboards de solo lectura

Abre **Enlaces públicos** en la cabecera del dashboard. Selecciona las tarjetas que quieres mostrar, revisa las tablas de origen y elige la caducidad. **Compartir** sigue gestionando los accesos por correo. Para gestionar enlaces públicos se necesita una sesión con permiso de edición del dashboard y membresía de editor, admin u owner del workspace. Los invitados quedan excluidos. Los tokens API de escritura del mismo workspace con acceso a todas las tablas pueden gestionarlos (véase [Automatización con token de API](#automatización-con-token-de-api)).

La página `/p/d/<token>` muestra el título y hasta ocho tarjetas por página. El enlace incluye las tarjetas elegidas de todas las pestañas en orden de tarjeta. Los datos de las consultas se actualizan al abrir la página. Se aplican únicamente los filtros guardados en cada tarjeta. Los filtros temporales del dashboard privado no restringen la publicación. Revisa todos los resultados, incluidas las columnas adicionales de **Ver datos**.

- Se admiten indicadores y series fijos locales, y consultas estructuradas de `local_baserow` sobre vistas `bi_views.tbl_…` de tablas activas del mismo workspace. El servidor reconstruye la proyección a partir del UUID de tabla y sus campos actuales. Se excluyen las consultas SQL libres, fuentes externas, tarjetas Markdown, adjuntos, relaciones directas y campos sensibles. Las tarjetas con configuración incompatible se omiten.
- Si cambia el nombre, tipo o consulta efectiva de una tarjeta, o cambia su contenido fijo publicado, el enlace deja de mostrarla mientras difiera de la versión autorizada. Tampoco incorpora tarjetas nuevas. Si ya no queda ninguna disponible, devuelve 404. Para publicar la selección actual, crea otro enlace y revoca el anterior. Regenerar solo cambia la URL.
- La gestión autenticada usa `/api/bi/dashboards/<id>/public`. GET devuelve enlaces activos y tarjetas elegibles con su tabla y revisión. POST recibe `cards` con 1 a 100 pares de `id` y `revision`, además de `expiresInDays` opcional (7, 30, 90 o nulo). Una selección desactualizada devuelve 409. POST con solo `linkId` regenera y DELETE con `linkId` revoca.
- Cada tarjeta se obtiene mediante `GET /api/public/d/<token>/cards/<cardId>`. La API devuelve `columns`, `rows` y `truncated`, con un máximo de 500 filas por tarjeta. No admite parámetros de consulta. Página y tarjetas comparten un máximo de 120 solicitudes por minuto y enlace. Se comprueban el tipo de enlace, su vigencia, la pertenencia al dashboard y la selección autorizada en cada lectura. La revocación impide nuevas lecturas, incluidos los accesos directos a tarjetas.

## Preparación de infraestructura por el dueño

1. Aplicar las migraciones Drizzle `0007_shared_views` y `0008_public_links` mediante el flujo de despliegue autorizado. Retira los tokens antiguos en claro. Los enlaces deben emitirse desde el diálogo.
2. Inyectar `FLUXTABLE_PUBLIC_ORIGIN` y `FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN` como orígenes HTTPS sin ruta y con nombres de host distintos. Sin esta separación se deshabilitan los adjuntos públicos. Inyectar `FLUXTABLE_ATTACHMENT_SECRET` desde el gestor de secretos en todas las réplicas. Sin clave compartida, cada proceso usa una clave efímera y las firmas dejan de funcionar al reiniciar o cambiar de proceso.
3. En el dominio de archivos permitir únicamente GET de `/api/public/attachments/*` hacia FluxTable, exigir TLS, conservar el Host validado y excluir cookies de sesión. La firma HMAC dura como máximo diez minutos. Se comprueban de nuevo el enlace, el registro y la columna. El navegador recibe una descarga con MIME verificado o binario genérico.
4. En Cloudflare Access limitar el Bypass a las rutas necesarias de `/p/*`, `/api/public/*` y `/_next/*`. Mantener protegida la API de administración. Desactivar la caché de páginas y API públicas. Excluir rutas con tokens y parámetros de firma de los registros de Caddy, cloudflared, analítica y trazas.
5. Comprobar desde una sesión anónima la consulta, el CSV, el dominio de descarga y el rechazo inmediato tras revocar. No usar información real en pruebas.
