# 🌐 Especificación de la API REST Dinámica y OpenAPI

Este documento define la interfaz de programación REST de **BaserowLite**, permitiendo la integración de scripts, n8n, Odoo o agentes mediante tokens con control de acceso por roles.

---

## 1. Autenticación y Cabeceras

Las operaciones privadas requieren sesión o un token API autorizado para el recurso. Ejemplo de cabecera Bearer:

```http
Authorization: Bearer br_live_abc123...
Content-Type: application/json
```

- Los tokens se generan desde la interfaz web con prefijo `br_live_` y se almacenan hasheados en PostgreSQL con algoritmo `sha256`.
- Scopes soportados: `records:read`, `records:write`, `schema:read`, `admin`.

---

### Permiso `schema` (crear tablas con token)

Apagado por defecto. Con `permissions = { "tables": "all", "mode": "read_write", "schema": true }` el token puede usar `POST /api/database/tables` en una base de su workspace. Los campos se crean con `POST /api/database/fields/table/{tableId}` (ya disponible para `read_write`). No permite borrar tablas ni campos, ni administrar bases, miembros, webhooks, tokens o enlaces públicos.

Se activa en un token existente desde el host de la base: `<lector del secreto> | scripts/token-schema.sh` (`--off` lo quita).

## 2. Endpoints de Datos (CRUD Dinámico de Registros)

### 2.1. Listar Registros con Filtros y Paginación
```http
GET /api/v1/workspaces/{workspaceId}/tables/{tableId}/records?page=1&limit=50&filter[fld_estado]=aprobado&sort=-fld_fecha
```

**Respuesta (`200 OK`):**
```json
{
  "total": 124,
  "page": 1,
  "limit": 50,
  "totalPages": 3,
  "records": [
    {
      "id": "e4b6d05f-7c1a-4c2d-8e6f-9a1b2c3d4e5f",
      "version": 3,
      "order": 1,
      "createdAt": "2026-11-16T12:00:00Z",
      "updatedAt": "2026-11-16T15:30:00Z",
      "data": {
        "fld_sku": "PRD-001",
        "fld_precio": 190000,
        "fld_estado": "opt_aprobado",
        "fld_activo": true
      },
      "relations": {
        "fld_proveedor": [
          { "id": "rec_999", "displayValue": "Navarino Corp" }
        ]
      },
      "attachments": {
        "fld_foto": [
          { "id": "att_111", "filename": "ficha.pdf", "url": "/api/v1/attachments/att_111" }
        ]
      }
    }
  ]
}
```

---

### 2.2. Crear Registro
```http
POST /api/v1/workspaces/{workspaceId}/tables/{tableId}/records
```

**Cuerpo (`application/json`):**
```json
{
  "data": {
    "fld_sku": "PRD-002",
    "fld_precio": 250000,
    "fld_estado": "opt_pendiente",
    "fld_activo": true
  }
}
```

**Respuesta (`201 Created`):**
Retorna el registro completo creado con `id`, `version: 1`, y timestamps.

---

### 2.3. Actualizar Registro (Concurrencia Optimista)
```http
PATCH /api/v1/workspaces/{workspaceId}/tables/{tableId}/records/{recordId}
```

**Cuerpo (`application/json`):**
```json
{
  "version": 3,
  "data": {
    "fld_precio": 240000
  }
}
```

**Respuestas:**
- `200 OK`: Modificación exitosa, devuelve registro con `version: 4`.
- `409 Conflict`: Si la versión en BD es mayor a la enviada.
  ```json
  {
    "error": "VERSION_CONFLICT",
    "message": "El registro fue modificado por otro proceso.",
    "currentVersion": 4
  }
  ```

---

### Validación de valores por tipo

Aplica a crear, editar, crear en lote y editar en lote, y solo a los campos enviados. El vacío (`null` o `""`) siempre se acepta.

| Tipo de campo | Regla | Código |
|---|---|---|
| Número, moneda, calificación | Número finito; el texto numérico (coma o punto decimal) se convierte | `INVALID_NUMBER` |
| Porcentaje y progreso | 0 a 100 | `INVALID_PERCENT` |
| Fecha | ISO (`AAAA-MM-DD`, con hora opcional) y existente en el calendario | `INVALID_DATE` |
| Sí/No | Booleano o `"true"`/`"false"` | `INVALID_BOOLEAN` |
| Selección única o múltiple | Id o etiqueta de una opción existente | `INVALID_OPTION` |
| Texto con `options.format` `email` o `url` | Formato básico; URL solo `http`/`https` | `INVALID_EMAIL`, `INVALID_URL` |
| Fórmula, lookup y rollup | No se escriben | `READ_ONLY_FIELD` |

`FLUXTABLE_VALIDATION_MODE` define el modo: `warn` (por defecto, también ante un valor desconocido) guarda y registra tabla, campo y código, sin el valor; `enforce` responde 400 `{ error, code, message, field, fieldId, errors[] }` y no escribe nada. En lote se rechaza el lote completo y `index` indica el primer elemento inválido. Un porcentaje fuera de rango en un campo numérico se rechaza en ambos modos.

### Autoría de los registros

Listar, leer, crear y editar (también en lote) entregan `_created_by`, `_updated_by` (`cliente:nombre` o `null`), `_created_at` y `_updated_at`. No se incluyen en los avisos de webhooks ni en los enlaces públicos.

### Exportación CSV

La app y `GET /api/public/views/{token}?format=csv` entregan el mismo formato: `;`, UTF-8 con BOM, CRLF y comillas dobladas. Las celdas de texto que empiezan con `=`, `+`, `-`, `@`, tabulación o retorno (también tras espacios) llevan un apóstrofo delante, que queda en el texto al reimportar. Los valores numéricos no cambian.

### 2.4. Eliminar Registro (Soft Delete / Papelera)
```http
DELETE /api/v1/workspaces/{workspaceId}/tables/{tableId}/records/{recordId}
```
**Respuesta:** `204 No Content`. El registro se marca con `deleted_at: NOW()` y es visible en la papelera durante 30 días.

---

## 3. Endpoints de Papelera y Restauración

- `GET /api/v1/workspaces/{workspaceId}/trash`: Lista registros, tablas y campos eliminados.
- `POST /api/v1/workspaces/{workspaceId}/trash/{recordId}/restore`: Restaura el elemento a su tabla original.

---

## 4. Importación y Exportación CSV

- `POST /api/v1/workspaces/{workspaceId}/tables/{tableId}/import-csv`: Carga archivo `multipart/form-data`, infiere automáticamente tipos de datos (número, fecha, texto) o permite mapear encabezados contra campos existentes.
- `GET /api/v1/workspaces/{workspaceId}/tables/{tableId}/export-csv`: Genera stream de descarga CSV con delimitador configurable (coma o punto y coma para Excel es-CL) y nombres legibles de columnas.

## 5. Contratos incorporados en el rediseño UX

- [Conversión de campos y adjuntos privados](fase_1_campos_y_acceso.md) describe la vista previa, confirmación, restauración y firmas.
- [Vistas guardadas](fase_2_3_rutas_y_vistas.md#contrato-de-persistencia-y-api) describe los endpoints de gestión, los ámbitos y el control de versiones.
- [Enlaces públicos](enlaces_publicos.md) documenta la gestión autenticada y las APIs de lectura anónima mediante token de publicación para tablas y dashboards. Las operaciones de publicación requieren sesión humana y permisos específicos.

La autorización de recursos se rige por el [modelo de amenazas](modelo_amenazas_ux.md).

## Notas y versión de un registro

Las respuestas de filas (listado, detalle, alta, edición y lote) incluyen `_version` (entero) y
`_content` (texto de las notas o `null`). Los webhooks no incluyen `_content`.

`POST` y `PATCH` de fila aceptan `_content` (texto o `null`, máximo 100.000 caracteres). También
aceptan `content`, salvo que con `user_field_names=true` la tabla tenga un campo llamado «content»:
en ese caso el campo tiene prioridad. Las notas nunca se guardan entre los datos de la fila.
`_content` y `_version` son nombres reservados.

Errores: `400 CONTENT_TOO_LONG`, `400 INVALID_CONTENT`. El cambio queda en la auditoría como
`content`, con el valor anterior y el nuevo.

### Control de versión

Envía `version` (el `_version` leído) en cada `PATCH`. Si la fila cambió, responde
`409 CONFLICT_OPTIMISTIC_LOCK` o `CONFLICT_CONCURRENT_UPDATE`: vuelve a leer la fila y decide antes
de reenviar. Sin `version` el comportamiento no cambia (gana la última escritura), por lo que se
recomienda que las integraciones la envíen.
