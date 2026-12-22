# Enlaces públicos de tablas

## Publicación

Guarda una vista compartida y abre **Enlaces públicos** en el menú de su pestaña. La publicación, la consulta de enlaces activos, la regeneración y la revocación requieren sesión humana y rol de workspace editor, admin u owner. Un rol global o de dashboard por sí solo no concede este permiso. Las vistas personales y los borradores locales quedan fuera.

Comprueba columnas, filtros, fórmulas, búsqueda y adjuntos antes de crear un enlace. Cualquiera con la URL verá los cambios guardados en la vista y los registros que cumplan sus filtros. Las fórmulas y las columnas calculadas pueden mostrar valores derivados de información privada. El enlace nunca incorpora columnas nuevas automáticamente. Al ocultar una columna en la vista deja de publicarse. Al volver a mostrarla se publica de nuevo si se incluyó al crear el enlace.

Copia la URL al crearla. El servidor solo conserva la huella SHA-256. **Regenerar** reemplaza la URL, invalida las firmas de descarga anteriores y mantiene la caducidad, los permisos y los contadores. **Revocar** bloquea las consultas siguientes. Los datos que alguien ya haya descargado o tenga en pantalla no pueden recuperarse.

## Contrato

- En `/api/database/views/<viewId>/public`, GET lista las opciones y enlaces activos. POST acepta `fieldIds`, `hiddenFieldIds`, `allowExport`, `allowAttachments`, `showSearch`, `updatedAt` y `expiresInDays` (7, 30, 90 o nulo). POST con solo `linkId` regenera. DELETE con `linkId` revoca. La URL se devuelve en la respuesta de creación o regeneración.
- `/p/<token>` y `/api/public/views/<token>` solo permiten GET. Admite `q` para buscar en los datos publicados y `format=csv` en la API para descargarlos. El CSV incluye nombres de adjuntos. Las URLs de descarga se entregan en la página y en el JSON. Ambos orígenes públicos requieren acceso por red sin caché.
- Se examinan los primeros 5.000 registros activos por orden e identificador antes de filtrar, ordenar y buscar. Se indica el recorte en la página, en `truncated` y en `X-Results-Truncated` del CSV. Hay 50 registros por página y un máximo compartido de 120 solicitudes por minuto y enlace en PostgreSQL. Los contadores distinguen solicitudes y descargas de CSV o adjuntos.
- Las columnas marcadas en opciones como `sensitive`, `isSensitive` o `private` se excluyen. La aplicación no infiere sensibilidad por el nombre. La vista pública utiliza solo valores visibles al evaluar fórmulas. Las relaciones muestran texto. Para resolver una búsqueda o agregación dinámica debe estar visible la relación indicada por `relationFieldId`. Se usan `targetFieldId` o `fieldId` y, en agregaciones, `aggregation` o `rollupFunction` (SUM, COUNT o AVG). Solo se siguen relaciones registradas en el mismo workspace.
- Los tokens revocados, caducados o inexistentes, las vistas eliminadas y las configuraciones con filtros huérfanos devuelven 404. Los métodos de escritura en las rutas públicas devuelven 401.

## Preparación de infraestructura por el dueño

1. Aplicar la migración Drizzle `0008_public_links` mediante el flujo de despliegue autorizado. Retira los tokens antiguos en claro. Los enlaces deben emitirse desde el diálogo.
2. Inyectar `FLUXTABLE_PUBLIC_ORIGIN` y `FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN` como orígenes HTTPS sin ruta y con nombres de host distintos. Sin esta separación se deshabilitan los adjuntos públicos. Inyectar `FLUXTABLE_ATTACHMENT_SECRET` desde el gestor de secretos en todas las réplicas. Sin clave compartida, cada proceso usa una clave efímera y las firmas dejan de funcionar al reiniciar o cambiar de proceso.
3. En el dominio de archivos permitir únicamente GET de `/api/public/attachments/*` hacia FluxTable, exigir TLS, conservar el Host validado y excluir cookies de sesión. La firma HMAC dura como máximo diez minutos. Se comprueban de nuevo el enlace, el registro y la columna. El navegador recibe una descarga con MIME verificado o binario genérico.
4. En Cloudflare Access limitar el Bypass a las rutas necesarias de `/p/*`, `/api/public/*` y `/_next/*`. Mantener protegida la API de administración. Desactivar la caché de páginas y API públicas. Excluir rutas con tokens y parámetros de firma de los registros de Caddy, cloudflared, analítica y trazas.
5. Comprobar desde una sesión anónima la consulta, el CSV, el dominio de descarga y el rechazo inmediato tras revocar. No usar información real en pruebas.
