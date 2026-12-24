# Filas creadas con datos inventados (snadales/fluxtable#81)

Hasta esta corrección, «Nueva fila» y la vista Formulario creaban registros con un código
al azar, 1000 en números y montos, la primera opción, 10 % de avance, 4 estrellas y la fecha
del día. Los registros antiguos **no se modifican**. La consulta siguiente es de solo lectura
y lista los sospechosos para revisarlos a mano.

Patrón: campo principal de texto con un código `XXXX-123456` cuyo prefijo son los primeros
cuatro caracteres del nombre del campo en mayúsculas. Puede haber falsos positivos (códigos
escritos a mano o importados) y se escapan las filas cuyo código ya se editó.

```sql
SELECT r.table_id, r.id, f.name AS campo, r.data ->> f.id::text AS valor,
       r.created_by, r.created_at, r.version
FROM records r
JOIN fields f ON f.table_id = r.table_id AND f.is_primary
WHERE r.deleted_at IS NULL
  AND r.data ->> f.id::text ~ '^.{1,4}-[1-9][0-9]{5}$'
  AND left(r.data ->> f.id::text, -7) = left(upper(f.name), 4)
ORDER BY r.table_id, r.created_at;
```

`version = 1` indica que la fila no se ha editado desde que se creó.
