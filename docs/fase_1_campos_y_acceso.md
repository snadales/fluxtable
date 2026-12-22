# Campos, permisos y adjuntos · fase 1 (#67)

## Convertir una columna

En la grilla, abrir «Acciones de columna», elegir «Editar campo», seleccionar el tipo y pulsar «Vista previa». La conversión modifica la columna existente sin duplicarla y conserva su UUID, nombre y orden. La grilla usa el nombre para mostrar los datos y el UUID para modificar el campo. Los campos protegidos, calculados, vinculados y de adjuntos quedan fuera de este flujo.

El servidor admite texto, número, moneda, fecha, selección simple, casilla, calificación y progreso. Porcentaje usa `number` con `options.format = 'percent'`. Un valor 45 se muestra como 45 %. El cambio de formato deja intactos los valores numéricos, incluidas las cadenas heredadas. Las escrituras de porcentajes se validan entre 0 y 100. Progreso conserva su barra.

Para previsualizar, enviar un POST a `/api/database/fields/<fieldId>/convert` con el cuerpo siguiente.

```json
{ "targetType": "number", "options": { "format": "percent" }, "dryRun": true }
```

La respuesta indica las filas compatibles en `affected`, el total de errores en `failed`, hasta cinco ejemplos en `samples`, los errores en `failures` y una `revision`. La interfaz ofrece un CSV de los errores. Para confirmar, repetir con `dryRun: false` y la revisión recibida. El servidor recalcula la conversión. Devuelve 409 si cambió la revisión o encuentra dependencias y 422 si hay valores incompatibles. No hay conversión parcial ni forzada. El PATCH que cambia el tipo o activa o desactiva el porcentaje utiliza el mismo proceso. Enviar los cambios de otros metadatos por separado.

La copia de conversión guarda el estado de esa columna en el JSON de `snapshots`. El guardado incluye la copia, el campo, las celdas y los eventos en una transacción. «Deshacer» llama a `POST /api/database/snapshots/<snapshotId>/restore`. El editor dispone de 30 segundos para revertir su propia conversión. Un administrador o propietario también puede restaurarla después desde las copias de la tabla. Se rechaza la restauración si la columna cambió, faltan registros afectados o aparecen dependencias. Los cambios en otras columnas se conservan.

## Acceso privado

La matriz está en [el modelo de amenazas](modelo_amenazas_ux.md). La API de campos de una tabla indica el rol efectivo en la cabecera `X-Workspace-Role`. Los permisos se verifican en el servidor. Un recurso ajeno devuelve 404 y una acción insuficientemente autorizada en el espacio propio devuelve 403.

- Configurar `FLUXTABLE_WEBHOOK_HOSTS` con los hosts HTTPS permitidos separados por comas. Incluir el puerto si es distinto de 443. Se exige coincidencia exacta y se rechazan credenciales en la URL y redirecciones. Sin lista se bloquean las altas, los cambios de URL y los envíos, incluidos los de webhooks existentes. La lista debe identificar destinos y DNS de confianza.
- En varias réplicas, inyectar la misma clave aleatoria mediante `FLUXTABLE_ATTACHMENT_SECRET`. Sin esta variable, cada proceso usa una clave temporal y el reinicio invalida sus firmas.
- La subida requiere `file`, `recordId` y `fieldId` de tipo adjunto. Devuelve una URL firmada HMAC-SHA-256 válida diez minutos. Para renovarla usar `POST /api/v1/attachments/<id>` con acceso de lectura. La firma cubre el adjunto, el registro, el campo y la caducidad. El GET privado por UUID sigue disponible por compatibilidad. En todos los casos se comprueban la identidad y la pertenencia actuales. La publicación de adjuntos se detalla en [Enlaces públicos](enlaces_publicos.md).
- Se admiten imágenes JPEG, PNG, GIF y WebP, PDF, ZIP, DOCX, XLSX y texto UTF-8 en TXT, JSON, CSV, TSV y MD. Se verifica extensión y firma de archivo o codificación. Solo las imágenes raster permitidas se sirven en línea. Los documentos de Office se tratan como ZIP y los archivos heredados desconocidos se descargan como binarios. Las descargas llevan `private, no-store` y `nosniff`.
