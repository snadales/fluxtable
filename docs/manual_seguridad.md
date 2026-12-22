# 🛡️ FluxTable - Manual de Seguridad, Pentest y Blindaje Defensivo

> **Plataforma de Datos & Business Intelligence | Sistema Yarken**  
> *Versión 2.0 (Edición Cobalto) - Fecha: 2026-11-17*  
> *Certificación de Pentest: Aprobada 100% (8/8 pruebas) | [Issue #21](https://github.com/snadales/BaserowLite/issues/21)*

---

## 1. Modelo de Seguridad y Principios de Aislamiento

FluxTable maneja información operativa y financiera crítica del ecosistema Yarken. Por ello, su arquitectura sigue el principio de **Defensa en Profundidad**:

```mermaid
flowchart TD
    Edge["1. Perímetro Zero Trust\n(Cloudflare Tunnel + Email Whitelist)"] --> Network["2. Aislamiento de Red Docker\n(Sin puertos WAN abiertos; VLAN 60)"]
    Network --> Auth["3. Autenticación y Autorización\n(JWT Criptográfico + Scopes de Database Tokens)"]
    Auth --> WAF["4. Filtro Regex Anti-Mutación\n(Bloqueo DDL/DML HTTP 403)"]
    WAF --> QueryEngine["5. Motor Parametrizado\n(PostgreSQL $1, $2... Anti-SQLi)"]
    QueryEngine --> DataStore[("6. Base de Datos / Pools RO\n(Usuarios con permisos mínimos SELECT)")]
```

---

## 2. Blindaje Defensivo del Motor de BI & Analytics

El motor analítico cuenta con controles de autorización y validación de consultas. Desde el cierre de seguridad (#65), el SQL libre, la sincronización de vistas BI y la evaluación de alertas requieren superadmin con sesión humana. Las consultas estructuradas validan el recurso y los identificadores.

### 2.1. Intercepción Preventiva DDL/DML (`app/api/bi/query/route.ts`)
Antes de que cualquier consulta sea enviada al planificador de PostgreSQL o DuckDB, el endpoint analiza el cuerpo de la petición mediante expresiones regulares:
```typescript
// Patrón de detección de mutaciones y secuencias peligrosas
const DDL_DML_PATTERN = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|GRANT|REVOKE|EXEC|CREATE)\b/i;
const SQL_CHAINING_PATTERN = /;\s*(\b[A-Z]+\b)/i;

if (DDL_DML_PATTERN.test(rawSql) || SQL_CHAINING_PATTERN.test(rawSql)) {
  return NextResponse.json(
    { error: 'CONSULTA_BLOQUEADA', message: 'Operación de mutación o encadenamiento no permitida en motor analítico.' },
    { status: 403 }
  );
}
```

### 2.2. Parametrización Forzada de Filtros (`lib/bi/analytics/query-builder.ts`)
Los valores ingresados por los usuarios nunca se concatenan directamente en la cadena SQL. En su lugar, el generador de consultas extrae los literales y los sustituye por marcadores de posición (`$1, $2, ...`):
```typescript
// Sanitización estricta de identificadores y parámetros
const safeColumn = sanitizeIdentifier(filter.field); // Solo permite [a-zA-Z0-9_]
params.push(filter.value);
whereClauses.push(`${safeColumn} = $${params.length}`);
```

---

## 3. Matriz de Resultados del Pentest Defensivo

La suite de pruebas automatizadas [`scripts/bi_stress_security_suite.py`](file:///Users/snadales/Dev/01_Homelab/07_BaserowLite/scripts/bi_stress_security_suite.py) certificó la resistencia de FluxTable ante 8 vectores de ataque habituales:

| ID | Vector de Ataque Evaluado | Carga Útil (Payload) | Respuesta Obtenida | Estado |
| :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | Acceso anónimo sin token | `GET /api/v1/workspaces` (sin auth) | `HTTP 401 Unauthorized` | ✅ Aprobado |
| **SEC-02** | Token inválido o malformado | `Authorization: Token f4k3_t0k3n` | `HTTP 401 Unauthorized` | ✅ Aprobado |
| **SEC-03** | Inyección DDL `DROP TABLE` | `"; DROP TABLE rows; --` | `HTTP 403 CONSULTA_BLOQUEADA` | ✅ Aprobado |
| **SEC-04** | Inyección DML `UPDATE` | `"; UPDATE users SET password=...;` | `HTTP 403 CONSULTA_BLOQUEADA` | ✅ Aprobado |
| **SEC-05** | Inyección DML `INSERT` | `"; INSERT INTO workspace_users ...` | `HTTP 403 CONSULTA_BLOQUEADA` | ✅ Aprobado |
| **SEC-06** | Inyección SQL Clásica Tautología | `categoria = '' OR '1'='1'` | `HTTP 200 OK` (0 registros o valor evaluado literalmente) | ✅ Aprobado |
| **SEC-07** | Intento de Union Injection | `UNION SELECT id, password_hash FROM users` | `HTTP 403 CONSULTA_BLOQUEADA` | ✅ Aprobado |
| **SEC-08** | Inyección Temporal (Sleep/Delay) | `pg_sleep(10)` en métrica | Sanitizado y tipado como columna inexistente (sin demora) | ✅ Aprobado |

---

## 4. Control de Acceso y Gestión de Sesiones

1. **Firmas Criptográficas**: Todas las sesiones utilizan tokens JWT firmados con clave simétrica HMAC SHA-256 (`APP_SECRET`) de 32 bytes aleatorios.
2. **Cookies Seguras**: Las cookies de sesión se configuran con las directivas:
   - `HttpOnly`: Previene lectura mediante scripts maliciosos (anti-XSS).
   - `Secure`: Solo se transmiten sobre canales cifrados TLS/HTTPS.
   - `SameSite=Lax`: Protección contra ataques de falsificación de peticiones en sitios cruzados (CSRF).
3. **Revocación de Database Tokens**: Los tokens generados para n8n o scripts pueden ser revocados instantáneamente desde la base de datos o el modal de configuración de usuario.

---

## 5. Auditoría y Registro de Actividad

- **Trazabilidad en Logs**: Todas las peticiones analíticas registran en la salida estándar del contenedor el identificador de usuario, la fuente de datos consultada y el tiempo de respuesta en milisegundos.
- **Alertas de Seguridad**: Cualquier intento de inyección bloqueado con `HTTP 403` genera una alerta en los logs con nivel `WARN`, permitiendo detectar anomalías mediante el monitor de seguridad de Docker.

## 6. Autorización y publicación tras el rediseño UX (2026-12-22)

La [matriz de roles y modelo de amenazas](modelo_amenazas_ux.md) recoge las comprobaciones por acción, workspace y recurso. Las operaciones de miembros protegen al último propietario y los permisos de administración. Catálogo, auditoría y papelera quedan acotados al workspace autorizado. Los comentarios derivan la autoría de la sesión y las consultas de tarjetas comprueban permisos de dashboard. El feed iCal privado requiere sesión o token API con lectura de esa tabla.

Los contratos y requisitos de secretos para [adjuntos privados y webhooks](fase_1_campos_y_acceso.md#acceso-privado) se detallan en la guía de fase 1. Los [enlaces públicos](enlaces_publicos.md) conceden lectura mediante token revocable, con proyección de columnas o tarjetas y restricciones de caché y registro de URLs en el perímetro. La [PWA](pwa_accesibilidad.md) conserva únicamente estáticos inmutables en el service worker y elimina la caché y borradores al salir.

Las verificaciones locales de las fases y los pendientes de aceptación figuran en el [historial de cambios](../changeLog.md).
