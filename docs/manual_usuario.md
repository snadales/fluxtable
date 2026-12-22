# 📖 FluxTable - Manual de Usuario Final

> **Plataforma de Datos & Business Intelligence | Sistema Yarken**  
> *Edición Cobalto, actualizada con el rediseño UX del 2026-12-22*
>
> *Acceso Web: [https://fluxtable.yarken.cl](https://fluxtable.yarken.cl)*

---

## 1. Introducción a FluxTable

**FluxTable** es el centro neurálgico de gestión de datos, modelado relacional y análisis de inteligencia de negocios (BI) del Sistema Yarken. Diseñado con una interfaz moderna y eficiente basada en el **Brandbook Yarken Cobalto**, combina la flexibilidad visual de una hoja de cálculo relacional (estilo Airtable/Baserow) con la potencia analítica de tableros ejecutivos en tiempo real (estilo Metabase).

---

## 2. Jerarquía y Conceptos Clave

FluxTable organiza la información en una estructura de 4 niveles jerárquicos:

```mermaid
flowchart TD
    W["Espacio de Trabajo (Workspace)\nej: Yarken Homelab"] --> B["Base de Datos / Aplicación\nej: Control Financiero"]
    B --> T["Tablas Operativas\nej: Gastos, Proveedores, Facturas"]
    B --> BI["Centro de BI & Analytics\nej: Tablero Ejecutivo MoM"]
    T --> V["Vistas de Datos\n(Grid, Kanban, Formulario, Calendario)"]
    BI --> D["Dashboards / Paneles"]
    D --> C["Tarjetas Analíticas (Cards)\n(KPIs, Series de Tiempo, Barras)"]
```

1. **Espacio de Trabajo (Workspace)**: Contenedor global que agrupa bases de datos, miembros del equipo y políticas de acceso.
2. **Base de Datos / Aplicación**: Conjunto temático de tablas relacionales y paneles analíticos.
3. **Tablas**: Colecciones de registros estructurados organizados por columnas tipadas.
4. **Vistas**: Distintas perspectivas de los datos de una tabla (Grid, Kanban, Formulario, Calendario) con filtros y ordenamientos guardados.
5. **Paneles BI (Dashboards)**: Cuadros de mando con gráficos, KPIs, comparativas periódicas y umbrales de alerta.

---

## 3. Navegación e Interfaz

La interfaz sigue una arquitectura de **Shell Raíz Persistente (Single-Shell)** bajo el **Brandbook Cobalto**:
- **Barra Global de Pestañas Multi-Documento (`DocumentTabBar`)**:
  - Ubicada en la parte superior, permite mantener abiertas simultáneamente múltiples pestañas de trabajo: Espacios de Trabajo (Home), Tablas de datos (`T865`), Dashboards consolidados (`D001`) y Catálogos de Módulos.
  - Cada pestaña recuerda su posición, filtros y vistas, y puede cerrarse individualmente con una cruz (`×`).
- **Barra Lateral Izquierda Unificada (`AppSidebar`)**:
  - **Selector de Workspace (`[N] Negocios ▾`)**: Menú desplegable para conmutar al instante entre espacios de trabajo.
  - **Tarjeta de Usuario (`SE Sebastián Nadales ▾`)**: Acceso rápido a perfil, preferencias, cambio de nombre y cierre de sesión.
  - **Buscador Rápido (`Cmd/Ctrl+K`)**: Busca tablas y dashboards.
  - **Accesos de Sistema**: `Espacios de Trabajo` (con contador en vivo), `Recientes`, `Papelera` y `Registro de auditoría`.
  - **Árbol de Carpetas y Módulos**: Despliega la jerarquía de módulos del área. Al hacer clic en un módulo abre su Catálogo de Negocio, y al expandir el chevron revela sus Indicadores (K), Gráficos (G), Tablas (T) y Dashboards (D).
- **Catálogo Estructurado de Activos (`AssetCatalogView`)**:
  - Clasifica los componentes del módulo en 4 secciones canónicas: `01 Indicadores`, `02 Gráficos`, `03 Tablas` y `05 Dashboards`.
  - Botón interactivo `[+ Nueva Subcarpeta]` para crear subcarpetas anidadas con emojis y colores.
- **Inspector de Receta de Construcción de KPIs (`KpiRecipeModal`)**:
  - Al hacer clic en cualquier indicador ($K001-K999$), se despliega un inspector con el valor en vivo, la consulta SQL / Metabase de construcción, la ventana de refresco y el semáforo de umbrales SLA (**Óptimo**, **Advertencia**, **Crítico**), con accesos directos a la tabla fuente o al tablero.

Las tablas y dashboards tienen enlaces persistentes que recuperan el documento y la vista o pestaña seleccionada. Consulta [Rutas persistentes y vistas guardadas](fase_2_3_rutas_y_vistas.md#abrir-y-compartir-enlaces) para copiar enlaces y navegar entre documentos.

En iPhone y iPad puedes instalar FluxTable desde Safari y usar la interfaz adaptativa. Véase [PWA y accesibilidad](pwa_accesibilidad.md).

---

## 4. Gestión de Tablas y Columnas

### 4.1. Creación de Campos (Columnas)
Al pulsar sobre el botón **+** en la cabecera de la tabla, puede seleccionar entre los siguientes tipos de datos:

| Tipo de Campo | Descripción | Ejemplo de Uso |
| :--- | :--- | :--- |
| **Texto Corto** | Cadena de texto de una sola línea | Nombre de proveedor, SKU |
| **Texto Largo** | Texto multilínea con formato enriquecido | Notas de auditoría, descripción |
| **Número** | Valores enteros o decimales con formato | Cantidad, precio unitario |
| **Porcentaje** | Número con formato porcentual de 0 a 100 | 45 se muestra como 45 % |
| **Selección Única** | Lista desplegable con etiquetas de color | Estado: *Pendiente*, *Aprobado*, *Rechazado* |
| **Selección Múltiple** | Asignación de varias etiquetas simultáneas | Categorías: *Hardware*, *Docker*, *Redes* |
| **Fecha / Hora** | Selector de calendario con formato regional | Fecha de vencimiento, emisión |
| **Casilla (Boolean)** | Selector binario Si / No | ¿Facturado?, ¿Revisado? |
| **Enlace a Tabla** | Relación 1:N o N:M con otra tabla | Vincular *Gasto* con un *Proveedor* |
| **Fórmula** | Expresiones matemáticas o lógicas | `IF(field('Monto') > 100000, 'Alto', 'Normal')` |
| **Adjuntos** | Carga de archivos, imágenes y PDFs | Comprobantes de transferencia, facturas |

### 4.2. Edición Rápida de Registros
- **Doble clic en celda**: Edita directamente el contenido in-line.
- **Pegado masivo**: Puede copiar rangos desde Excel o Google Sheets y pegarlos con `Ctrl+V` / `Cmd+V`.
- **Panel de Fila (Expand Row)**: Al pulsar la barra espaciadora sobre una fila seleccionada, se abre un modal lateral con todos los campos del registro detallados.

### 4.3. Cambiar el tipo de una columna

En **Acciones de columna → Editar campo**, elige el tipo, revisa la vista previa y confirma la conversión. Se conserva la columna original, con su identificador, nombre y orden. Los detalles de compatibilidad, porcentaje y recuperación están en [Convertir una columna](fase_1_campos_y_acceso.md#convertir-una-columna).

---

## 5. Vistas Disponibles

Puede crear múltiples vistas para una misma tabla sin alterar los datos subyacentes. Las vistas son compartidas por defecto. Los cambios de filtros, orden y columnas se guardan explícitamente y también se pueden guardar como vistas personales. Consulta [cómo guardar y recuperar una vista](fase_2_3_rutas_y_vistas.md#guardar-y-recuperar-una-vista).

### 5.1. Vista Grid (Hoja de Cálculo)
- Perspectiva clásica tabular de alto rendimiento.
- Permite arrastrar columnas para reorganizarlas, cambiar su ancho y congelar columnas principales a la izquierda.
- Opciones de densidad de fila: *Compacta*, *Estándar* y *Cómoda*.

### 5.2. Vista Kanban
- Organiza los registros en columnas verticales agrupadas por un campo de **Selección Única**.
- Arrastre tarjetas entre columnas para actualizar su estado de forma instantánea.

### 5.3. Vista Formulario
- Genera un formulario de ingreso de datos ideal para capturar respuestas o nuevos registros.
- El acceso a la vista de formulario requiere sesión y permisos sobre la tabla. Para publicar datos de solo lectura, utiliza [Enlaces públicos](enlaces_publicos.md).

### 5.4. Vista Calendario
- Representa los registros en una cuadrícula mensual o semanal según el campo de fecha seleccionado.

---

## 6. Módulo de BI & Analytics

El motor de BI de FluxTable le permite crear visualizaciones directas sobre tablas locales o fuentes conectadas del homelab (Odoo ERP, Voz Service, Pimcore).

### 6.1. Creación de una Tarjeta Analítica (Card)
1. Ingrese a la sección **BI & Analytics** en la barra lateral.
2. Pulse el botón **+ Nueva Tarjeta**.
3. Seleccione la **Fuente de Datos** (`Local FluxTable`, `Odoo ERP`, `Voz Service`).
4. Configure la consulta:
   - **Métrica**: Elija la función de agregación (`SUM`, `AVG`, `COUNT`, `MIN`, `MAX`, `PERCENTILE_90`).
   - **Campo a Agregar**: Seleccione el valor numérico (ej: `total_amount`).
   - **Agrupar por**: Dimensión categórica o temporal (ej: `created_at` por Mes, Día o Año; o `category_id`).
   - **Comparación Temporal**: Active la casilla *Comparar Período* para visualizar la variación porcentual frente al mes anterior (**MoM**) o año anterior (**YoY**).
5. Seleccione la **Visualización**:
   - **KPI Grande**: Muestra el valor acumulado con tipografía `JetBrains Mono` y una flecha verde o roja indicando la variación.
   - **Serie de Tiempo**: Gráfico lineal o de área para tendencias continuas.
   - **Barras**: Comparación entre categorías o canales de venta.
   - **Tabla Agregada**: Resumen numérico con totales generales.

### 6.2. Dashboards y Organización
- **Carpetas y Etiquetas**: Organice sus tarjetas en carpetas temáticas (*Finanzas*, *Infraestructura*, *E-Commerce*) y asigne etiquetas de color para búsqueda instantánea.
- **Diseño Arrastrable (Grid Layout)**: Ajuste el tamaño de cada gráfico o arrástrelo a la posición deseada en el tablero.
- **Modo Pantalla Completa**: Pulse el botón de pantalla completa para proyectar el dashboard en monitores de monitoreo o reuniones ejecutivas.

### 6.3. Compartir un dashboard o una vista

**Compartir** en un dashboard permite conceder acceso por correo. Para lectores externos mediante una URL, utiliza **Enlaces públicos** en el dashboard o en una vista compartida guardada. Consulta la [guía de publicación](enlaces_publicos.md) para elegir columnas o tarjetas, configurar caducidad y revocar acceso.

### 6.4. Umbrales y Alertas Automáticas
Puede definir alertas en cualquier tarjeta analítica:
- **Condición**: *Valor mayor que*, *Valor menor que*, o *Variación porcentual superior a*.
- **Acción**: Despacho automático de evento a **n8n** vía Webhook para notificación inmediata por Telegram o correo electrónico a Sebastián.

---

## 7. Exportación e Integraciones

- **Exportar Tabla**: En la barra de la tabla, seleccione **Más → CSV**. Se respetan los filtros, el orden y las columnas visibles de la grilla.
- **Tokens de Acceso**: En el menú *My Settings > Database Tokens*, puede generar credenciales permanentes para conectar n8n, scripts de Python o agentes de IA.
