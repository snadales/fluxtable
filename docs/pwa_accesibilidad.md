# FluxTable en iPhone y iPad

## Instalación

1. Abre la URL HTTPS habitual de FluxTable en Safari e inicia sesión.
2. Pulsa Compartir y elige «Añadir a pantalla de inicio».
3. Confirma «Añadir» y abre el icono de FluxTable.

El manifest declara el modo autónomo y se proporciona un icono de inicio de 180 px para iOS. Si el perímetro de acceso vuelve a solicitar autenticación desde el icono, inicia sesión allí: Safari y la aplicación instalada pueden mantener sesiones separadas. Los [enlaces persistentes](fase_2_3_rutas_y_vistas.md) son URLs normales, y el sistema operativo decide dónde abrirlas.

La aplicación requiere conexión para leer y editar datos. El service worker de producción guarda únicamente recursos estáticos inmutables propios. Las peticiones a APIs, documentos, páginas públicas y adjuntos pasan por red. Al cerrar sesión se eliminan los borradores de vistas y Cache Storage antes de salir.

## Uso adaptativo

- En iPhone, usa la barra inferior para tablas, dashboards, búsqueda y menú lateral. La cuadrícula se convierte en tarjetas paginadas; toca una tarjeta para abrir la ficha y editar los campos. Desliza desde el borde izquierdo de la ficha para volver o arrastra desde la parte superior del listado para actualizar. También puedes usar Cerrar registro y Más → Actualizar registros.
- En iPad vertical, la navegación lateral se abre sobre el contenido. La cuadrícula tiene desplazamiento propio y los controles tienen objetivos táctiles de 44 px.
- En iPad horizontal y escritorio, se muestra la cuadrícula completa.
- En la barra de tabla, `/` enfoca la búsqueda, `F` abre filtros, `Mayús+Enter` crea un registro y `Esc` cierra el panel. `Cmd/Ctrl+K` abre el buscador de tablas y dashboards. Pulsa `?` para consultar los atajos.
- En cuadrícula utiliza las flechas para cambiar de celda, Enter para editar y Espacio para abrir el registro o alternar una casilla. Tab permite salir de la cuadrícula.

## Validación manual pendiente en dispositivos

Usar una cuenta de pruebas y verificar en Safari de iPhone/iPad: instalación, apertura sin barra del navegador, teclado numérico y selector de fecha, área segura, rotación, volver a la tabla, filtros, creación, edición, salida y revocación de enlaces públicos. Comprobar también con VoiceOver y realizar la prueba de usabilidad con tres personas prevista en el diseño aprobado.
