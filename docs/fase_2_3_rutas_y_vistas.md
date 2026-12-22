# Rutas persistentes y vistas guardadas · fases 2 y 3 (#68 y #69)

## Abrir y compartir enlaces

| Ruta | Destino |
| --- | --- |
| `/t/<tabla>` | Vista predeterminada de la tabla o cuadrícula base. |
| `/t/<tabla>/v/<vista>` | Vista guardada por UUID. `grid` identifica la cuadrícula base. |
| `/d/<id>` | Dashboard por UUID, con la pestaña seleccionada en `?tab=`. |
| `/p/<token>` | Vista de tabla publicada de solo lectura. |
| `/p/d/<token>` | Dashboard publicado de solo lectura. |

Los enlaces privados requieren sesión y permisos sobre el recurso. Si se solicita iniciar sesión, el destino se conserva tanto con acceso local como con Google mediante un `next` relativo validado. Los enlaces antiguos `/?dashboard=<código>&tab=…` redirigen al ID autorizado. La navegación permite recargar o usar el historial del navegador. Si la vista ya no existe o pertenece a otra persona, se muestra un aviso y se abre la predeterminada o la cuadrícula.

La barra de tabla reúne el selector de vista, el menú de vista, la copia de enlace, filtros, orden, agrupación, campos, búsqueda y **Nueva fila**. **Más** agrupa las acciones adicionales según el rol. Usa `Cmd/Ctrl+K` para buscar tablas y dashboards.

En la URL de tabla, `q` representa la búsqueda, `f` los filtros y `r` el registro abierto. Los cambios de búsqueda y filtros reemplazan la URL sin añadir entradas al historial. Al copiar el enlace, si los filtros exceden 2 KB se omiten con un aviso. Para compartir fuera del equipo, consulta [Enlaces públicos](enlaces_publicos.md).

## Guardar y recuperar una vista

1. Abre la tabla y ajusta los filtros (Y/O), el orden multinivel, los campos visibles, su posición y anchura, la agrupación y las opciones de presentación.
2. Desde la barra **Vista modificada** o el menú de vista, elige **Guardar como vista** o **Guardar como nueva** y asigna un nombre. La vista será compartida con el workspace. **Guardar como personal** crea una vista visible solo para tu usuario.
3. Sobre una vista existente editable, pulsa **Guardar** para actualizarla o **Descartar** para volver a lo guardado. Puedes fijar una vista compartida como predeterminada desde el menú.
4. Si otra persona ha guardado cambios mientras editabas, compara mediante **Ver cambios**, guarda una nueva vista o usa **Descartar y cargar versión actual**.

Los cambios en la configuración se mantienen en un borrador local asociado al usuario hasta guardarlos explícitamente. Al abrir una vista, la URL tiene prioridad sobre el borrador y este sobre la configuración guardada. El cierre de sesión elimina los borradores. La exportación CSV desde la grilla respeta filtros, orden y columnas visibles.

Owner, admin y editor pueden gestionar vistas compartidas, incluida su duplicación, bloqueo, orden, selección predeterminada y eliminación. Una vista bloqueada debe desbloquearse antes de editarla. Viewer puede ajustar el borrador y guardar y gestionar sus vistas personales. Solo las vistas compartidas pueden marcarse como predeterminadas o [publicarse](enlaces_publicos.md). El acceso depende también de la pertenencia a la tabla.

## Contrato de persistencia y API

La migración `0007_shared_views` conserva las vistas existentes como compartidas y selecciona la predeterminada inicial por orden e identificador. Véase el [modelo de datos](dataModel.md).

- GET y POST de `/api/database/views/table/<tableId>` listan y crean las vistas accesibles. El ámbito `scope` es `shared` por defecto o `personal`. El propietario de una vista personal se obtiene de la sesión.
- PATCH y DELETE de `/api/database/views/table/<tableId>/<viewId>` modifican o eliminan la vista. POST de `/api/database/views/<viewId>/duplicate` permite duplicarla y PATCH de `/api/database/views/reorder` permite reordenar las vistas.
- `lib/grid-view-config.ts` valida configuraciones heredadas (v0) y v1. Las nuevas configuraciones referencian campos por ID. La v1 conserva filtros agrupados, columnas ocultas y ordenadas, anchos, orden de registros, búsqueda, agrupación, altura, alternancia de filas, opciones de formato condicional y campos de Kanban/calendario.
- El guardado de v1 exige `If-Match` o `updatedAt`. Una versión desactualizada devuelve 409. Por compatibilidad, se acepta el PATCH antiguo completo sin versión en vistas v0 o vacías. Una configuración inválida se conserva y se señala en la interfaz.
- Las vistas personales se excluyen de las consultas de otros usuarios y de las copias de tabla.

Consulta el [modelo de amenazas](modelo_amenazas_ux.md), la [conversión de campos](fase_1_campos_y_acceso.md) y la [guía para iPhone/iPad](pwa_accesibilidad.md).
