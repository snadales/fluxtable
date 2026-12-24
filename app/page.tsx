'use client';

import { dashboardPath, dashboardTab, navigate } from '@/lib/navigation';
import { gridPath, readFilters, fitsLink } from '@/lib/grid-navigation';
import { mobileGesture } from '@/lib/mobile-gestures';
import { MobileRecords, RecordField } from '@/components/grid/mobile-records';
import { decidedTextFields } from '@/lib/decided-text-fields';
import { QuickNavigation } from '@/components/grid/quick-navigation';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createRowSaver, type Conflict, type ServerRow } from '@/lib/client/save-row';
import { ConflictDialog } from '@/components/grid/conflict-dialog';
import { createNoteSaver, patchNotes } from '@/lib/client/notes';
import { DataGrid, ColumnDef, RowData } from '@/components/grid/data-grid';
import { CalendarView } from '@/components/calendar/calendar-view';
import { FilterPopover, FilterCondition } from '@/components/grid/filter-popover';
import { SortPopover, SortCondition } from '@/components/grid/sort-popover';
import { FieldsPopover } from '@/components/grid/fields-popover';
import { ViewActions } from '@/components/grid/view-actions';
import { useSavedGridViews } from '@/components/grid/use-saved-grid-views';
import { mapViewFields, queryGrid } from '@/lib/grid-query';
import { emptyConfig, type GridViewConfig, type SavedGridView } from '@/lib/grid-view-config';
import { BaseSettingsModal, BaseMetadata } from '@/components/modals/base-settings-modal';
import { ApiTokensModal } from '@/components/modals/api-tokens-modal';
import { NewTableModal } from '@/components/modals/new-table-modal';
import { NewFieldModal } from '@/components/modals/new-field-modal';
import { WorkspacesDashboard, WorkspaceGroup } from '@/components/workspaces/workspaces-dashboard';
import { WorkspaceUserMenu } from '@/components/modals/workspace-user-menu';
import { AdminToolsModal } from '@/components/modals/admin-tools-modal';
import { MySettingsModal } from '@/components/modals/my-settings-modal';
import { TableWebhooksModal } from '@/components/modals/table-webhooks-modal';
import { TableSnapshotsModal } from '@/components/modals/table-snapshots-modal';
import { BiAnalyticsPage } from '@/components/bi/bi-analytics-page';
import { SharedDashboardsShell } from '@/components/bi/shared-dashboards-shell';
import { useDashboardStore } from '@/lib/bi/state/dashboard-store';
import { FluxTableLogo } from '@/components/brand/brand-logo';
import { getBaseUrl } from '@/lib/brand-config';
import { AppSidebar } from '@/components/navigation/app-sidebar';
import { AssetCatalogView } from '@/components/assets/asset-catalog-view';
import { DocumentTabBar, DocumentTab } from '@/components/navigation/document-tab-bar';
import { CommentsDrawer } from '@/components/comments/comments-drawer';
import { AuditLogDrawer } from '@/components/audit/audit-log-drawer';
import { DrawerImageGallery, extractImageUrls, isWebUrl } from '@/components/ui/image-preview';
import { KpiRecipeModal } from '@/components/modals/kpi-recipe-modal';
import { NewModuleModal } from '@/components/modals/new-module-modal';
import { NewFolderModal } from '@/components/modals/new-folder-modal';
import { WorkspaceMembersModal } from '@/components/modals/workspace-members-modal';
import { 
  Database, Table as TableIcon, LayoutGrid, Kanban as KanbanIcon, 
  Calendar as CalendarIcon, FileText, Search, Download, Plus, Filter, ArrowUpDown, X, 
  Trash2, RotateCcw, RefreshCw, CheckCircle2, AlertCircle, Eye, Rss, Copy, Check,
  Ship, Package, ShoppingCart, Briefcase, BarChart2, Globe, Settings,
  ChevronDown, Folder, Palette, LayoutDashboard,
  Webhook, History, Layers, MoreHorizontal, MessageSquare
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { ProgressBar } from '@/components/ui/progress-bar';
import { Rating } from '@/components/ui/rating';
import { formatCurrency, formatDate, formatNumber } from '@/lib/formatters';

const DEFAULT_COLUMNS: ColumnDef[] = [
  { id: 'Código Contenedor', name: 'Código Contenedor', type: 'text', width: 170, isPrimary: true },
  { 
    id: 'Estado Embarque', 
    name: 'Estado Embarque', 
    type: 'select', 
    width: 170,
    options: {
      options: [
        { id: 'opt_fabrica', value: 'En Fábrica', color: 'yellow' },
        { id: 'opt_transito', value: 'En Tránsito', color: 'blue' },
        { id: 'opt_aduana', value: 'En Aduana San Antonio', color: 'orange' },
        { id: 'opt_bodega', value: 'Recibido en Bodega', color: 'green' },
      ]
    }
  },
  { 
    id: 'Inversión FOB', 
    name: 'Inversión FOB', 
    type: 'currency', 
    width: 150,
    options: { currencySymbol: 'US$', precision: 2, thousandsSeparator: ',', decimalSeparator: '.' }
  },
  { 
    id: 'Costo Final Puesto', 
    name: 'Costo Final Puesto', 
    type: 'currency', 
    width: 170,
    options: { currencySymbol: '$', precision: 0, thousandsSeparator: '.', decimalSeparator: ',' }
  },
  { id: 'Avance Logístico', name: 'Avance Logístico', type: 'progress', width: 150 },
  { id: 'Calificación Naviera', name: 'Calificación Naviera', type: 'rating', width: 160 },
  { id: 'Fecha Estimada Arribo', name: 'Fecha Estimada Arribo', type: 'date', width: 160, options: { dateFormat: 'DD/MM/YYYY' } },
];

export default function HomePage() {
  const [columns, setColumns] = useState<ColumnDef[]>(DEFAULT_COLUMNS);
  const [rows, setRows] = useState<RowData[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [activeView, setActiveView] = useState<SavedGridView['type']>('grid');
  const [activeCustomViewName, setActiveCustomViewName] = useState<string>('Todos los Servicios');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRecord, setSelectedRecord] = useState<RowData | null>(null);
  const recordId = selectedRecord?.id;

  // Escrituras en serie por registro, con la versión conocida de cada uno.
  const [rowSaver] = useState(createRowSaver);
  const { versions } = rowSaver;

  // La fila mostrada queda igual a la versión del servidor, salvo lo que aún se está enviando.
  const applyServerRow = (rowId: string, server: ServerRow, pending = new Set<string>()) => {
    const apply = (r: RowData): RowData => ({
      ...r,
      version: server._version ?? r.version,
      data: {
        ...r.data,
        ...Object.fromEntries(Object.keys(r.data)
          .filter((key) => server[key] !== undefined && !pending.has(key))
          .map((key) => [key, server[key]])),
      },
      content: server._content !== undefined ? server._content ?? '' : r.content,
    });
    setRows((prev) => prev.map((r) => (r.id === rowId ? apply(r) : r)));
    setSelectedRecord((prev) => (prev?.id === rowId ? apply(prev) : prev));
  };

  // Un aviso de conflicto a la vez.
  const [conflict, setConflict] = useState<(Conflict & { resolve: (answer: 'mine' | 'theirs') => void }) | null>(null);
  const conflictTurn = useRef<Promise<unknown>>(Promise.resolve());
  const askConflict = (data: Conflict) => {
    const answer = conflictTurn.current.then(() => new Promise<'mine' | 'theirs'>((resolve) => {
      setConflict({ ...data, resolve: (choice) => { setConflict(null); resolve(choice); } });
    }));
    conflictTurn.current = answer;
    return answer;
  };
  const [, setNoteTick] = useState(0);
  const [notes] = useState(() => createNoteSaver(
    (rowId, tableId, content, base) => rowSaver.queue(rowId, async () => {
      const result = await patchNotes({
        url: `/api/database/rows/table/${tableId}/${rowId}?user_field_names=true`,
        content, base, version: versions.get(rowId),
      });
      if (result.version) versions.set(rowId, result.version);
      if (result.conflicted) rowSaver.markStale(rowId);
      if (result.row) applyServerRow(rowId, result.row);
      if (result.ok) {
        const apply = (r: RowData) => ({ ...r, content });
        setRows((prev) => prev.map((r) => (r.id === rowId ? apply(r) : r)));
        setSelectedRecord((prev) => (prev?.id === rowId ? apply(prev) : prev));
      }
      return result;
    }),
    () => setNoteTick((n) => n + 1),
  ));

  // Cambio de registro o cierre: primero se guardan las notas pendientes.
  const openRecord = async (next: RowData | null) => {
    if (recordId && recordId !== next?.id && !(await notes.flush(recordId))) {
      setNotice('No se guardaron las notas; el registro sigue abierto.');
      return;
    }
    setSelectedRecord(next);
  };
  const openRecordRef = useRef(openRecord);
  openRecordRef.current = openRecord;

  // Salidas que no pasan por openRecord (navegar a otra tabla o vista).
  useEffect(() => {
    if (!recordId) return;
    return () => { void notes.flush(recordId).then((ok) => { if (!ok) setNotice('No se guardaron las notas de un registro. Ábrelo para reintentar.'); }); };
  }, [recordId, notes]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (notes.hasPending()) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [notes]);

  useEffect(() => {
    if (!recordId) return;
    const previous = document.activeElement as HTMLElement | null;
    const closeButton = document.querySelector<HTMLElement>('[aria-label="Cerrar registro"]');
    closeButton?.focus();
    function close(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) void openRecordRef.current(null);
    }
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('keydown', close);
      if (previous?.isConnected) previous.focus();
    };
  }, [recordId]);
  const [syncStatus, setSyncStatus] = useState<'saved' | 'saving' | 'error'>('saved');
  const [showTrashModal, setShowTrashModal] = useState(false);
  const [trashItems, setTrashItems] = useState<any[]>([]);

  // Filtros, Ordenamientos y Visibilidad de Campos
  const toolbar = React.useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<string | null>(null);
  const toggle = (name: string) => setPanel(current => current === name ? null : name);
  useEffect(() => {
    const closeOutside = (e: PointerEvent) => {
      if (!toolbar.current?.contains(e.target as Node)) setPanel(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setPanel(null);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', escape);
    };
  }, []);
  useEffect(() => {
    if (!panel) return;
    const trigger = toolbar.current?.querySelector<HTMLElement>('[aria-expanded="true"]');
    const popup = toolbar.current?.querySelector<HTMLElement>('[data-toolbar-popover]');
    if (!trigger || !popup) return;
    const focusable = () => Array.from(popup!.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], textarea:not(:disabled)'
    )).filter(element => element.getClientRects().length > 0);
    focusable()[0]?.focus();
    function keyboard(event: KeyboardEvent) {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) trigger?.focus();
      if (event.key !== 'Tab' || !popup?.contains(document.activeElement)) return;
      const controls = focusable();
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener('keydown', keyboard);
    return () => {
      document.removeEventListener('keydown', keyboard);
      if (document.activeElement === document.body) trigger.focus();
    };
  }, [panel]);
  useEffect(() => {
    function shortcuts(event: KeyboardEvent) {
      if (!toolbar.current || event.altKey || event.ctrlKey || event.metaKey ||
          (event.target as HTMLElement)?.closest('input, textarea, select, [contenteditable="true"]') ||
          document.querySelector('dialog[open]')) return;
      if (event.key === '/') {
        event.preventDefault();
        toolbar.current.querySelector<HTMLElement>('[aria-label="Buscar registros"]')?.focus();
      } else if (event.key.toLowerCase() === 'f') {
        event.preventDefault();
        setPanel(current => current === 'Filter' ? null : 'Filter');
      } else if (event.shiftKey && event.key === 'Enter') {
        event.preventDefault();
        toolbar.current.querySelector<HTMLElement>('[data-new-record]')?.click();
      }
    }
    window.addEventListener('keydown', shortcuts);
    return () => window.removeEventListener('keydown', shortcuts);
  }, []);
  const [filters, setFilters] = useState<FilterCondition[]>([]);
  const [sorts, setSorts] = useState<SortCondition[]>([]);
  const [hiddenFieldIds, setHiddenFieldIds] = useState<string[]>([]);
  const [showIcalModal, setShowIcalModal] = useState(false);
  const [conditionalFormatting, setConditionalFormatting] = useState(true);
  const [copiedIcal, setCopiedIcal] = useState(false);

  // Estados de Grid Avanzado (Issue #26)
  const [rowHeight, setRowHeight] = useState<'compact' | 'medium' | 'tall'>('medium');
  const [zebraStriping, setZebraStriping] = useState<boolean>(false);
  const [groupByColumnId, setGroupByColumnId] = useState<string | null>(null);
  const [viewSearch, setViewSearch] = useState('');

  // Estados de Comentarios Contextuales (Issue #28)
  const [showCommentsDrawer, setShowCommentsDrawer] = useState(false);
  const [showAuditDrawer, setShowAuditDrawer] = useState(false);
  const [activeCommentTarget, setActiveCommentTarget] = useState<{
    type: 'row' | 'table' | 'dashboard' | 'card';
    id: string;
    title: string;
  }>({
    type: 'table',
    id: '865',
    title: 'Lotes de Importación',
  });

  // Metadatos de Base y Tabla (Nombres, Descripciones, Categorías, Iconos, Colores, Tags)
  const [metadata, setMetadata] = useState<BaseMetadata>({
    baseName: 'Operaciones & Compras',
    baseDescription: 'Control operativo de compras internacionales y arribos marítimos',
    baseCategory: 'Operaciones & Compras',
    baseIcon: 'ship',
    baseColor: 'blue',
    baseTags: ['logistica', 'compras', 'navarino'],
    tableName: 'Lotes de Importación',
    tableDescription: 'Contenedores marítimos, avance logístico, costos FOB y fechas de arribo',
    tableIcon: 'package',
    tableColor: 'blue',
    tableTags: ['embarques', '2026', 'puerto'],
  });

  // Usuario y Sesión
  const [user, setUser] = useState<{
    id?: string;
    name: string;
    email: string;
    role: string;
    avatarInitials: string;
    isZeroTrust: boolean;
  }>({
    name: 'Sebastián Nadales',
    email: 'snadales@gmail.com',
    role: 'superadmin',
    avatarInitials: 'SN',
    isZeroTrust: true,
  });

  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showBaseSettingsModal, setShowBaseSettingsModal] = useState(false);
  const [showWorkspaceMembersModal, setShowWorkspaceMembersModal] = useState(false);
  const [showApiTokensModal, setShowApiTokensModal] = useState(false);
  const [showNewTableModal, setShowNewTableModal] = useState(false);
  const [showNewFieldModal, setShowNewFieldModal] = useState(false);
  const [showNewModuleModal, setShowNewModuleModal] = useState(false);
  const [newModuleWorkspaceId, setNewModuleWorkspaceId] = useState<string>('');
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [folderModalContext, setFolderModalContext] = useState<{
    baseId?: string | null;
    baseName?: string;
    parentFolderId?: string | null;
    parentFolderName?: string;
  }>({});

  // Navegación de Workspaces y Modales Globales
  const [viewMode, setViewMode] = useState<'workspaces' | 'database' | 'analytics' | 'catalog'>('workspaces');
  const [catalogContext, setCatalogContext] = useState<{
    base: any;
    defaultTab?: 'indicators' | 'charts' | 'tables' | 'dashboards';
  } | null>(null);

  // Sistema de Pestañas Multi-Documento (Issue #33)
  const [openTabs, setOpenTabs] = useState<DocumentTab[]>([
    {
      id: 'workspaces',
      title: 'Espacios de Trabajo',
      type: 'workspaces',
      closable: false,
    },
    {
      id: 'table-865',
      title: 'Lotes de Importación',
      code: 'T865',
      type: 'table',
      closable: true,
      params: { tableId: '865' },
    },
  ]);
  const [activeTabId, setActiveTabId] = useState<string>('workspaces');
  const [inspectingKpiCode, setInspectingKpiCode] = useState<string | null>(null);

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isPhone, setIsPhone] = useState(false);
  const touchOrigin = React.useRef<{ x: number; y: number } | null>(null);
  const startGesture = (event: React.TouchEvent<HTMLElement>, surface: 'records' | 'detail') => {
    touchOrigin.current = null;
    if (!isPhone || event.touches.length !== 1 ||
        (event.target as HTMLElement).closest('input, textarea, select') ||
        (surface === 'records' && event.currentTarget.scrollTop > 0)) return;
    touchOrigin.current = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  };
  const endGesture = (event: React.TouchEvent<HTMLElement>, surface: 'records' | 'detail') => {
    const start = touchOrigin.current;
    touchOrigin.current = null;
    if (!start || event.changedTouches.length !== 1) return null;
    return mobileGesture(start, { x: event.changedTouches[0].clientX, y: event.changedTouches[0].clientY }, surface);
  };
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const update = () => setIsPhone(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  // Móvil (<768px): el sidebar arranca colapsado para no ocupar el 65% de la pantalla
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      setIsSidebarOpen(false);
    }
  }, []);
  const [workspaces, setWorkspaces] = useState<WorkspaceGroup[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [showWorkspaceUserMenu, setShowWorkspaceUserMenu] = useState(false);
  const [showAdminToolsModal, setShowAdminToolsModal] = useState(false);
  const [showMySettingsModal, setShowMySettingsModal] = useState(false);
  const [showWebhooksModal, setShowWebhooksModal] = useState(false);
  const [showSnapshotsModal, setShowSnapshotsModal] = useState(false);

  // Tablas dinámicas y tabla activa
  const [currentBaseId, setCurrentBaseId] = useState<string>('282');
  const [currentTableId, setCurrentTableId] = useState<string>('865');
  const [tableAccess, setTableAccess] = useState<{ id: string; role: string | null; canPublish: boolean }>();
  const tableRole = tableAccess?.id === currentTableId ? tableAccess.role : null;
  const canManage = tableRole === 'admin' || tableRole === 'owner';
  const canEdit = canManage || tableRole === 'editor';
  const [editingColumn, setEditingColumn] = useState<ColumnDef>();
  const [conversion, setConversion] = useState<{ tableId: string; snapshotId: string }>();
  useEffect(() => {
    if (!conversion) return;
    const timer = setTimeout(() => setConversion(undefined), 30000);
    return () => clearTimeout(timer);
  }, [conversion]);

  const [loadedTable, setLoadedTable] = useState('');
  const [filterOp, setFilterOp] = useState<'and' | 'or'>('and');
  const [fieldOrder, setFieldOrder] = useState<string[]>([]);
  const [fieldWidths, setFieldWidths] = useState<Record<string, number>>({});
  const [kanban, setKanban] = useState(emptyConfig.kanban);
  const [calendar, setCalendar] = useState(emptyConfig.calendar);
  const applySavedView = useCallback((view: SavedGridView | null, { type, config }: Pick<SavedGridView, 'type' | 'config'>) => {
    setActiveView(type);
    setActiveCustomViewName(view?.name ?? 'Todos los Servicios');
    setFilterOp(config.filters.op);
    setFilters(config.filters.conditions);
    setSorts(config.sorts);
    setHiddenFieldIds(config.hiddenFieldIds);
    setFieldOrder(config.fieldOrder);
    setFieldWidths(config.fieldWidths);
    setGroupByColumnId(config.groupByFieldId);
    setRowHeight(config.rowHeight);
    setZebraStriping(config.zebra);
    setConditionalFormatting(config.conditionalFormatting.length > 0);
    setSearchQuery(config.search ?? '');
    setKanban(config.kanban);
    setCalendar(config.calendar);
  }, []);
  const config: GridViewConfig = {
    ...emptyConfig, filters: { op: filterOp, conditions: filters }, sorts, hiddenFieldIds,
    fieldOrder, fieldWidths, groupByFieldId: groupByColumnId, rowHeight, zebra: zebraStriping,
    conditionalFormatting: conditionalFormatting ? ['default'] : [], search: searchQuery || null, kanban, calendar,
  };
  const savedGrid = useSavedGridViews(loadedTable === currentTableId ? currentTableId : '', columns,
    { config, type: activeView }, viewMode === 'database' && activeCustomViewName !== 'Operaciones & Recursos', applySavedView);
  useEffect(() => {
    toolbar.current?.querySelector('nav [aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [savedGrid.selected?.id]);
  const stackField = kanban.stackFieldId ?? columns.find(c => c.type === 'select')?.id;
  const dateField = calendar.dateFieldId ?? columns.find(c => c.type === 'date')?.id;
  const [tablesList, setTablesList] = useState<Array<{
    id: string;
    legacyId?: number | null;
    name: string;
    description?: string;
    icon?: string;
    color?: string;
    tags?: string[];
  }>>([]);

  // Cargar metadatos de tabla y usuario al iniciar
  const metadataRequest = React.useRef(0);
  const loadMetadata = useCallback(async (targetId: string = currentTableId) => {
    try {
      const request = ++metadataRequest.current;
      const [tableRes, userRes] = await Promise.all([
        fetch(`/api/database/tables/${targetId}`),
        fetch('/api/v1/auth/me'),
      ]);

      if (tableRes.ok) {
        const json = await tableRes.json();
        if (request !== metadataRequest.current) return;
        if (json.base?.id) setCurrentBaseId(json.base.id);
        if (json.name) setOpenTabs(tabs => tabs.map(tab => tab.id === `table-${targetId}` ? { ...tab, title: json.name } : tab));
        setMetadata((prev) => ({
          ...prev,
          baseName: json.base?.name || prev.baseName,
          baseDescription: json.base?.description || prev.baseDescription,
          baseCategory: json.base?.category || prev.baseCategory,
          baseIcon: json.base?.icon || prev.baseIcon,
          baseColor: json.base?.color || prev.baseColor,
          baseTags: json.base?.tags || prev.baseTags,
          tableName: json.name || prev.tableName,
          tableDescription: json.description || prev.tableDescription,
          tableIcon: json.icon || prev.tableIcon,
          tableColor: json.color || prev.tableColor,
          tableTags: json.tags || prev.tableTags,
        }));
      }

      if (userRes.ok) {
        const uJson = await userRes.json();
        setUser({
          id: uJson.id,
          name: uJson.name,
          email: uJson.email,
          role: uJson.role,
          avatarInitials: uJson.avatarInitials || 'SN',
          isZeroTrust: uJson.isZeroTrust,
        });
      }
    } catch (e) {
      console.error('Error cargando metadatos iniciales:', e);
    }
  }, [currentTableId]);

  // Cargar lista de todas las tablas activas
  const loadTablesList = useCallback(async () => {
    try {
      const res = await fetch('/api/database/tables');
      if (res.ok) {
        const list = await res.json();
        setTablesList(list);
      }
    } catch (e) {
      console.error('Error cargando lista de tablas:', e);
    }
  }, []);

  // Columnas visibles según selección del usuario
  const orderedColumns = useMemo(() => {
    const order = new Map(fieldOrder.map((id, index) => [id, index]));
    return columns.map(c => Object.hasOwn(fieldWidths, c.id) ? { ...c, width: fieldWidths[c.id] } : c)
      .sort((a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size));
  }, [columns, fieldOrder, fieldWidths]);
  const visibleColumns = useMemo(() => orderedColumns.filter(c => !hiddenFieldIds.includes(c.id)),
    [orderedColumns, hiddenFieldIds]);

  // 1. Cargar datos reales y columnas dinámicas desde la API local
  const dataRequest = React.useRef(0);
  const loadData = useCallback(async (targetId: string = currentTableId) => {
    const request = ++dataRequest.current;
    try {
      setIsLoading(true);
      setLoadError(false);

      // Cargar campos dinámicos
      let currentCols: ColumnDef[] = DEFAULT_COLUMNS;
      try {
        const fieldsRes = await fetch(`/api/database/fields/table/${targetId}`);
        if (request !== dataRequest.current) return;
        setTableAccess({ id: targetId, role: fieldsRes.ok ? fieldsRes.headers.get('X-Workspace-Role') : null,
          canPublish: fieldsRes.ok && fieldsRes.headers.get('X-Can-Publish') === 'true' });
        if (fieldsRes.ok) {
          const fData = await fieldsRes.json();
          if (request !== dataRequest.current) return;
          if (Array.isArray(fData)) {
            currentCols = fData.map((f: any) => ({
              id: f.name,
              fieldId: f.id,
              name: f.name,
              type: f.type,
              width: f.width || 170,
              isPrimary: !!f.isPrimary,
              options: f.options || {},
              protegido: f.protegido ?? undefined,
            }));
            setColumns(currentCols);
          } else {
            setColumns(DEFAULT_COLUMNS);
          }
        }
      } catch (fErr) {
        console.warn('Usando columnas por defecto:', fErr);
        setColumns(DEFAULT_COLUMNS);
      }

      // Cargar filas
      const res = await fetch(`/api/database/rows/table/${targetId}?user_field_names=true`);
      if (res.ok) {
        const json = await res.json();
        if (request !== dataRequest.current) return;
        const mappedRows: RowData[] = (json.results || []).map((r: any) => {
          const rowData: Record<string, any> = {};
          currentCols.forEach((col) => {
            rowData[col.id] = r[col.id] !== undefined ? r[col.id] : '';
          });
          return {
            id: r.id,
            order: parseFloat(r.order) || 1,
            version: r._version,
            data: rowData,
            content: r._content ?? '',
            actorLineage: r._actor_lineage || {},
          };
        });
        mappedRows.forEach((r) => versions.set(r.id, r.version));
        setRows(mappedRows);
        return mappedRows;
      } else if (request === dataRequest.current) {
        setLoadError(true);
      }
    } catch (e) {
      if (request === dataRequest.current) setLoadError(true);
      console.error('Error al cargar datos:', e);
    } finally {
      if (request === dataRequest.current) {
        setIsLoading(false);
        setLoadedTable(targetId);
      }
    }
  }, [currentTableId, versions]);

  // Cargar workspaces
  const loadWorkspaces = useCallback(async () => {
    try {
      const res = await fetch('/api/database/workspaces');
      if (res.status === 401) {
        window.location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setWorkspaces(data);
      }
    } catch (e) {
      console.error('Error cargando workspaces:', e);
    }
  }, []);

  useEffect(() => {
    loadWorkspaces();
    loadTablesList();
    loadMetadata();
    loadData();
  }, [loadWorkspaces, loadTablesList, loadMetadata, loadData]);

  // Abrir base de datos desde el dashboard de workspaces
  const handleOpenDatabase = async (baseId: string) => {
    setCurrentBaseId(baseId);
    try {
      const res = await fetch(`/api/database/tables?base_id=${baseId}`);
      if (res.ok) {
        const tList = await res.json();
        if (tList.length > 0) {
          const firstTbl = tList[0];
          const tableIdentifier = firstTbl.legacyId ? String(firstTbl.legacyId) : firstTbl.id;
          await openTableTab(tableIdentifier, firstTbl.name);
          return;
        } else {
          await loadMetadata(baseId);
          setRows([]);
        }
      }
    } catch (e) {
      console.error('Error abriendo base:', e);
    }
    setViewMode('database');
  };

  // Crear workspace
  const handleCreateWorkspace = async () => {
    const name = prompt('Nombre del nuevo Espacio de Trabajo:');
    if (!name?.trim()) return;

    try {
      const res = await fetch('/api/database/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      });
      if (res.ok) {
        await loadWorkspaces();
      }
    } catch (e) {
      console.error('Error creando workspace:', e);
    }
  };

  // Crear módulo/carpeta en workspace (Issue #35)
  const handleCreateDatabaseInWorkspace = (workspaceId: string) => {
    setNewModuleWorkspaceId(workspaceId || activeWorkspaceId || workspaces[0]?.id || '');
    setShowNewModuleModal(true);
  };

  // Crear subcarpeta anidada (Issue #36)
  const handleOpenCreateSubfolder = (
    baseId?: string | null,
    baseName?: string,
    parentFolderId?: string | null,
    parentFolderName?: string
  ) => {
    setFolderModalContext({ baseId, baseName, parentFolderId, parentFolderName });
    setShowNewFolderModal(true);
  };

  // Cambiar entre tablas
  const handleSwitchTable = useCallback((tableIdentifier: string) => {
    if (tableIdentifier === currentTableId) return;
    setLoadedTable('');
    setPanel(null);
    setCurrentTableId(tableIdentifier);
    setRows([]);
    setSearchQuery('');
    setSelectedRecord(null);
    setNotice('');
  }, [currentTableId]);

  // Selección y Conmutación de Pestañas (Issue #33)
  const handleSelectTab = useCallback(async (tabId: string) => {
    setActiveTabId(tabId);
    const targetTab = openTabs.find((t) => t.id === tabId);
    if (!targetTab) return;

    if (targetTab.type === 'workspaces') {
      setViewMode('workspaces');
    } else if (targetTab.type === 'table') {
      const targetTableId = targetTab.params?.tableId;
      if (targetTableId && targetTableId !== currentTableId) {
        handleSwitchTable(targetTableId);
      }
      setViewMode('database');
    } else if (targetTab.type === 'dashboard') {
      const targetDashId = targetTab.params?.dashboardId;
      if (targetDashId) {
        useDashboardStore.getState().selectDashboard(targetDashId);
      }
      setViewMode('analytics');
    } else if (targetTab.type === 'catalog') {
      if (targetTab.params?.base) {
        setCatalogContext({
          base: targetTab.params.base,
          defaultTab: targetTab.params.defaultCatalogTab || 'indicators',
        });
      }
      setViewMode('catalog');
    }
  }, [openTabs, currentTableId, handleSwitchTable]);

  // Abrir tabla en pestaña
  const openTableTab = useCallback(async (tableIdentifier: string, nameHint?: string) => {
    const tabId = `table-${tableIdentifier}`;
    const foundTable = tablesList.find(t => t.id === tableIdentifier || String(t.legacyId) === tableIdentifier);
    const title = nameHint || foundTable?.name || metadata.tableName || `Tabla ${tableIdentifier}`;
    const code = foundTable?.legacyId ? `T${String(foundTable.legacyId).padStart(3, '0')}` : undefined;

    setOpenTabs((prev) => {
      const exists = prev.some((t) => t.id === tabId);
      if (exists) {
        return prev;
      }
      return [
        ...prev,
        {
          id: tabId,
          title,
          type: 'table',
          code,
          closable: true,
          params: { tableId: tableIdentifier },
        },
      ];
    });

    setActiveTabId(tabId);
    handleSwitchTable(tableIdentifier);
    setViewMode('database');
  }, [tablesList, metadata.tableName, handleSwitchTable]);

  // Abrir dashboard en pestaña
  const openDashboardTab = useCallback(async (dashboardId?: string, codeHint?: string, nameHint?: string) => {
    let store = useDashboardStore.getState();
    if (!dashboardId && !store.dashboards.length) {
      await store.fetchDashboardsAndFolders();
      store = useDashboardStore.getState();
    }

    let targetId = dashboardId;
    let foundDash = store.dashboards?.find(d => d.id === targetId || d.code === targetId);

    // Si no se encuentra el dashboard solicitado o no se pasó ID, seleccionar el primer dashboard disponible
    if (!targetId && !foundDash && store.dashboards && store.dashboards.length > 0) {
      foundDash = store.dashboards[0];
      targetId = foundDash.id || foundDash.code;
    }

    const effectiveId = foundDash?.id || targetId || 'D002';
    const tabId = `dashboard-${effectiveId}`;
    const title = nameHint || foundDash?.name || `Dashboard ${effectiveId}`;
    const code = codeHint || foundDash?.code || 'D';

    setOpenTabs((prev) => {
      const exists = prev.some((t) => t.id === tabId);
      if (exists) {
        return prev;
      }
      return [
        ...prev,
        {
          id: tabId,
          title,
          type: 'dashboard',
          code,
          closable: true,
          params: { dashboardId: effectiveId },
        },
      ];
    });

    setActiveTabId(tabId);
    setViewMode('analytics');
    await useDashboardStore.getState().selectDashboard(effectiveId);
  }, []);

  const [pendingPath, setPendingPath] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const dashboardLoading = useDashboardStore(s => s.isLoading);
  const dashboard = useDashboardStore(s => s.activeDashboard);
  const dashboardTabId = useDashboardStore(s => s.activeTabId);
  const [initialized, setInitialized] = useState(false);
  const restoring = React.useRef(false);
  // El store puede notificar cambios antes de que React aplique pendingPath al volver atrás.
  const restoringDashboard = React.useRef(false);
  const restore = React.useRef(() => {});
  restore.current = () => {
    restoring.current = true;
    const path = location.pathname + location.search;
    const parts = location.pathname.split('/');
    restoringDashboard.current = parts[1] === 'd';
    setPanel(null);
    setNotice('');
    setSelectedRecord(null);
    if (parts[1] === 't') {
      setPendingPath(path);
      void openTableTab(parts[2]);
    } else if (parts[1] === 'd') {
      setPendingPath(path);
      void openDashboardTab(parts[2]).then(() => {
        if (location.pathname + location.search !== path) return;
        const store = useDashboardStore.getState();
        const tab = dashboardTab(store.activeDashboard?.tabs ?? [], new URLSearchParams(location.search).get('tab'));
        if (tab) store.setActiveTab(tab.id);
        restoringDashboard.current = false;
        setPendingPath(null);
      });
    } else {
      setPendingPath(null);
      setViewMode('workspaces');
      setActiveTabId('workspaces');
    }
  };

  useEffect(() => {
    const read = () => restore.current();
    read();
    setInitialized(true);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);

  const showOperations = useCallback(() => {
    setActiveView('grid');
    setActiveCustomViewName('Operaciones & Recursos');
    const visible = ['Servicio', 'Host', 'Criticidad', 'Watchdog WF009', 'Recursos (RAM/CPU)', 'Estado', 'URL / Acceso'];
    setHiddenFieldIds(columns.filter(c => !visible.includes(c.name)).map(c => c.id));
  }, [columns]);

  // Una entrada del historial se aplica después de recibir tanto vistas como filas.
  useEffect(() => {
    if (!pendingPath?.startsWith('/t/') || !savedGrid.loaded || isLoading || loadedTable !== currentTableId) return;
    const url = new URL(pendingPath, location.origin);
    const [, , table, , id] = url.pathname.split('/');
    if (table !== currentTableId) {
      setPendingPath(null);
      return;
    }
    const builtIn = ['grid', 'operations', 'calendar', 'kanban', 'form'].includes(id);
    const view = savedGrid.views.find(v => v.id === id);
    const fallback = savedGrid.views.find(v => v.isDefault);
    savedGrid.select(view ?? (builtIn ? null : fallback ?? null));
    if (id === 'grid') setActiveView('grid');
    else if (id === 'operations') showOperations();
    else if (id === 'calendar' || id === 'kanban' || id === 'form') setActiveView(id);
    else if (!view && id && !builtIn) setNotice('Vista no disponible. Se abrió la vista predeterminada.');
    const override = readFilters(url.searchParams.get('f'));
    if (override === null) setNotice('Se ignoraron los filtros inválidos o de más de 2 KB.');
    else if (override) {
      const group = mapViewFields({ ...emptyConfig, filters: override }, columns).filters;
      setFilterOp(group.op);
      setFilters(group.conditions);
    }
    if (url.searchParams.has('q')) setSearchQuery(url.searchParams.get('q') ?? '');
    const rowId = url.searchParams.get('r');
    setSelectedRecord(rows.find(r => String(r.id) === rowId) ?? null);
    setPendingPath(null);
  }, [pendingPath, savedGrid, isLoading, loadedTable, currentTableId, rows, showOperations, columns]);

  useEffect(() => {
    if (restoringDashboard.current || pendingPath || !initialized) return;
    const replace = restoring.current;
    if (viewMode === 'analytics' || user.role === 'shared') {
      if (!dashboard || dashboardLoading) return;
      const index = dashboard.tabs?.findIndex((t: { id: string }) => t.id === dashboardTabId) ?? -1;
      navigate(dashboardPath(dashboard.id, Math.max(1, index + 1)), replace);
    } else if (viewMode === 'database') {
      if (!savedGrid.loaded) return;
      const view = savedGrid.selected?.id ?? (activeView === 'grid' && activeCustomViewName === 'Operaciones & Recursos' ? 'operations' : activeView);
      const path = gridPath(currentTableId, view, selectedRecord?.id, searchQuery, config.filters, savedGrid.selected?.config.filters,
        savedGrid.selected?.config.search ?? '');
      const sameRecord = new URLSearchParams(location.search).get('r') === (selectedRecord?.id ?? null);
      navigate(path, replace || (location.pathname === path.split('?')[0] && sameRecord));
    } else navigate('/', replace);
    restoring.current = false;
  }, [initialized, pendingPath, viewMode, user.role, dashboardLoading, dashboard, dashboardTabId, savedGrid, currentTableId,
    activeCustomViewName, activeView, selectedRecord, searchQuery, config.filters]);

  const openCatalogTab = useCallback((base: any, defaultTab: 'indicators' | 'charts' | 'tables' | 'dashboards' = 'indicators') => {
    const tabId = `catalog-${base.id || base.name}`;
    const title = `📁 ${base.name}`;

    setOpenTabs((prev) => {
      const exists = prev.some((t) => t.id === tabId);
      if (exists) {
        return prev.map(t => t.id === tabId ? { ...t, params: { base, defaultCatalogTab: defaultTab } } : t);
      }
      return [
        ...prev,
        {
          id: tabId,
          title,
          type: 'catalog',
          closable: true,
          params: { base, defaultCatalogTab: defaultTab },
        },
      ];
    });

    setActiveTabId(tabId);
    setCatalogContext({ base, defaultTab });
    setViewMode('catalog');
  }, []);

  // Cerrar pestaña
  const handleCloseTab = useCallback((tabId: string) => {
    setOpenTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx === -1) return prev;
      const nextTabs = prev.filter((t) => t.id !== tabId);

      if (tabId === activeTabId) {
        const nextActive = nextTabs[Math.max(0, idx - 1)] || nextTabs[0];
        if (nextActive) {
          setTimeout(() => {
            handleSelectTab(nextActive.id);
          }, 0);
        }
      }

      return nextTabs;
    });
  }, [activeTabId, handleSelectTab]);

  // Crear nueva tabla
  const handleCreateTable = async (newTableData: {
    name: string;
    description: string;
    icon: string;
    color: string;
    tags: string[];
  }) => {
    const res = await fetch('/api/database/tables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newTableData),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error creando tabla');
    }

    const created = await res.json();
    await loadTablesList();
    handleSwitchTable(created.id);
  };

  // Crear nueva columna
  const handleCreateField = async (newFieldData: {
    name: string;
    type: string;
    options?: Record<string, any>;
    width?: number;
  }) => {
    const res = await fetch(`/api/database/fields/table/${currentTableId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newFieldData),
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Error agregando columna');
    }

    const created = await res.json();
    const newCol: ColumnDef = {
      id: created.name,
      fieldId: created.id,
      name: created.name,
      type: created.type,
      width: created.width || 160,
      isPrimary: !!created.isPrimary,
      options: created.options || {},
    };
    setColumns((prev) => [...prev, newCol]);
  };

  // Guardar metadatos modificados
  const handleSaveMetadata = async (newMeta: BaseMetadata) => {
    const res = await fetch(`/api/database/tables/${currentTableId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newMeta),
    });

    if (res.ok) {
      setMetadata(newMeta);
      await loadTablesList();
    }
  };

  // Cargar papelera
  const loadTrash = async () => {
    try {
      const res = await fetch('/api/v1/trash');
      if (res.ok) {
        const json = await res.json();
        setTrashItems(json.trash || []);
      }
    } catch (e) {
      console.error('Error al cargar papelera:', e);
    }
  };

  // 2. Manejo de actualización de celdas con guardado asíncrono
  // `visto` es la fila tal como se mostraba al decidir (el panel de detalle guarda su propia copia).
  const handleCellChange = async (rowId: string, colId: string, newValue: any,
    visto = rows.find((r) => r.id === rowId)) => {
    if (!canEdit) return;
    const column = columns.find((c) => c.id === colId);
    const before = visto?.data[colId];
    // Cerrar el editor sin cambiar nada no es una edición.
    if (!column?.protegido && (before ?? '') === (newValue ?? '')) return;
    const textosVistos = columns.some((c) => c.id === colId && c.protegido)
      ? Object.fromEntries(decidedTextFields.map((name) => [name, visto?.data[name]]))
      : undefined;
    // Optimistic UI update
    setRows((prev) =>
      prev.map((r) => {
        if (r.id === rowId) {
          return {
            ...r,
            data: {
              ...r.data,
              [colId]: newValue,
            },
          };
        }
        return r;
      })
    );

    setSelectedRecord(prev => prev?.id === rowId ? { ...prev, data: { ...prev.data, [colId]: newValue } } : prev);

    // Guardado en segundo plano
    setSyncStatus('saving');
    const result = await rowSaver.saveRow(rowId, {
      url: `/api/database/rows/table/${currentTableId}/${rowId}?user_field_names=true`,
      changes: { [colId]: newValue },
      base: { [colId]: before },
      extra: { textos_vistos: textosVistos },
      ask: askConflict,
    });
    if (result.status !== 'error') {
      // Incluye los campos protegidos que el servidor reinicia (p. ej. la aprobación al editar el texto).
      applyServerRow(rowId, result.row, result.pending);
      setSyncStatus('saved');
      return;
    }
    setSyncStatus('error');
    if (result.code === 'SEEN_TEXT_MISMATCH' || result.code?.startsWith('CONFLICT_')) {
      // Lo mostrado quedó atrás: se recarga para que la persona decida sobre lo vigente.
      const fresh = (await loadData())?.find((r) => r.id === rowId);
      if (fresh) setSelectedRecord((prev) => (prev?.id === rowId ? fresh : prev));
      if (result.code === 'SEEN_TEXT_MISMATCH') window.alert(result.message);
    }
  };

  // 3. Añadir nueva fila
  const handleAddRow = async (open = false) => {
    if (!canEdit) return;
    setSyncStatus('saving');
    const newPayload: Record<string, any> = {};
    columns.forEach((c) => {
      if (c.type === 'number' && c.options?.format === 'percent') {
        newPayload[c.id] = null;
      } else if (c.isPrimary) {
        newPayload[c.id] = `${c.name.toUpperCase().slice(0, 4)}-${Math.floor(100000 + Math.random() * 900000)}`;
      } else if (c.type === 'currency' || c.type === 'number') {
        newPayload[c.id] = 1000;
      } else if (c.type === 'select') {
        const firstOpt = c.options?.options?.[0]?.id || c.options?.options?.[0]?.value || '';
        newPayload[c.id] = firstOpt;
      } else if (c.type === 'progress') {
        newPayload[c.id] = 10;
      } else if (c.type === 'rating') {
        newPayload[c.id] = 4;
      } else if (c.type === 'date') {
        newPayload[c.id] = new Date().toISOString().split('T')[0];
      } else if (c.type === 'boolean') {
        newPayload[c.id] = false;
      } else {
        newPayload[c.id] = '';
      }
    });

    try {
      const res = await fetch(`/api/database/rows/table/${currentTableId}?user_field_names=true`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPayload),
      });

      if (res.ok) {
        const created = await res.json();
        const newRow: RowData = {
          id: created.id,
          order: parseFloat(created.order) || rows.length + 1,
          version: created._version ?? 1,
          data: newPayload,
          content: created._content ?? '',
        };
        versions.set(newRow.id, newRow.version);
        setRows((prev) => [newRow, ...prev]);
        if (open) setSelectedRecord(newRow);
        setSyncStatus('saved');
      } else {
        setSyncStatus('error');
      }
    } catch (e) {
      console.error('Error creando fila:', e);
      setSyncStatus('error');
    }
  };

  // 4. Eliminar fila (Soft-delete hacia papelera)
  const handleDeleteRow = async (rowId: string) => {
    if (!confirm('¿Mover este registro a la papelera? Podrás restaurarlo en cualquier momento.')) return;

    try {
      const res = await fetch(`/api/database/rows/table/${currentTableId}/${rowId}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setRows((prev) => prev.filter((r) => r.id !== rowId));
        notes.discard(rowId);
        if (selectedRecord?.id === rowId) setSelectedRecord(null);
      }
    } catch (e) {
      console.error('Error eliminando fila:', e);
    }
  };

  // 5. Restaurar fila desde papelera
  const handleRestoreRow = async (recordId: string) => {
    try {
      const res = await fetch(`/api/v1/trash/${recordId}/restore`, {
        method: 'POST',
      });
      if (res.ok) {
        await loadTrash();
        await loadData();
      }
    } catch (e) {
      console.error('Error restaurando fila:', e);
    }
  };

  // 6. Exportar a CSV con BOM compatible con Excel es-CL
  const handleExportCSV = () => {
    const headers = visibleColumns.map((c) => `"${c.name.replace(/"/g, '""')}"`).join(';');
    const lines = processedRows.map((r) =>
      visibleColumns
        .map((c) => {
          const val = r.data[c.id];
          if (val === null || val === undefined) return '""';
          if (c.type === 'select') {
            const opt = c.options?.options?.find((o: any) => o.id === val);
            return `"${(opt?.value || val).toString().replace(/"/g, '""')}"`;
          }
          return `"${val.toString().replace(/"/g, '""')}"`;
        })
        .join(';')
    );

    const csvContent = '\uFEFF' + [headers, ...lines].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `export_lotes_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const processedRows = useMemo(() =>
    queryGrid(rows, columns, { op: filterOp, conditions: filters }, sorts, searchQuery),
  [rows, columns, filterOp, filters, sorts, searchQuery]);

  const renderIcon = (iconName: string, className: string = 'w-3.5 h-3.5') => {
    switch (iconName) {
      case 'ship': return <Ship className={className} />;
      case 'package': return <Package className={className} />;
      case 'cart': return <ShoppingCart className={className} />;
      case 'briefcase': return <Briefcase className={className} />;
      case 'chart': return <BarChart2 className={className} />;
      case 'globe': return <Globe className={className} />;
      case 'database': return <Database className={className} />;
      default: return <TableIcon className={className} />;
    }
  };

  const getThemeColor = (colorName: string) => {
    switch (colorName) {
      case 'emerald': return { bg: 'bg-emerald-600', text: 'text-emerald-600', border: 'border-emerald-600', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
      case 'purple': return { bg: 'bg-purple-600', text: 'text-purple-600', border: 'border-purple-600', badge: 'bg-purple-50 text-purple-700 border-purple-200' };
      case 'amber': return { bg: 'bg-amber-600', text: 'text-amber-600', border: 'border-amber-600', badge: 'bg-amber-50 text-amber-700 border-amber-200' };
      case 'rose': return { bg: 'bg-rose-600', text: 'text-rose-600', border: 'border-rose-600', badge: 'bg-rose-50 text-rose-700 border-rose-200' };
      case 'cyan': return { bg: 'bg-cyan-600', text: 'text-cyan-600', border: 'border-cyan-600', badge: 'bg-cyan-50 text-cyan-700 border-cyan-200' };
      case 'indigo': return { bg: 'bg-indigo-600', text: 'text-indigo-600', border: 'border-indigo-600', badge: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
      default: return { bg: 'bg-blue-600', text: 'text-blue-600', border: 'border-blue-600', badge: 'bg-blue-50 text-blue-700 border-blue-200' };
    }
  };

  // Invitado (#54): solo ve los dashboards compartidos con él, sin tablas ni administración.
  if (user.role === 'shared') {
    return <SharedDashboardsShell user={user} />;
  }

  return (
    <div className="app-shell flex flex-col overflow-hidden bg-slate-50 dark:bg-slate-950">
      {conflict && <ConflictDialog key={conflict.rowId} conflict={conflict} columns={columns} resolve={conflict.resolve} />}
      <QuickNavigation tables={tablesList} openTable={openTableTab} openDashboard={openDashboardTab} />
      {/* 0. Barra de Pestañas Global Multi-Documento (Issue #33) */}
      <DocumentTabBar
        tabs={openTabs}
        activeTabId={activeTabId}
        onSelectTab={handleSelectTab}
        onCloseTab={handleCloseTab}
      />

      {/* 1. Shell Principal con AppSidebar ÚNICO y Persistente (Issue #37) */}
      <div className="flex-1 flex overflow-hidden relative">
        <AppSidebar
          isOpen={isSidebarOpen}
          onToggle={() => setIsSidebarOpen(!isSidebarOpen)}
          workspaces={workspaces}
          currentWorkspaceId={activeWorkspaceId || workspaces[0]?.id}
          currentBaseId={currentBaseId}
          currentTableId={currentTableId}
          currentViewMode={viewMode}
          tablesList={tablesList}
          rowCount={rows.length}
          user={{
            name: user.name,
            email: user.email,
            role: user.role,
          }}
          onOpenUserMenu={() => setShowWorkspaceUserMenu(true)}
          onSelectWorkspace={(wsId) => {
            setActiveWorkspaceId(wsId);
            handleSelectTab('workspaces');
          }}
          onSelectBase={(baseId) => {
            const b = workspaces.flatMap((w) => w.bases).find((x) => x.id === baseId);
            if (b && b.subfolders) {
              openCatalogTab(b, 'tables');
            } else {
              handleOpenDatabase(baseId);
            }
          }}
          onSelectTable={(tableId) => {
            if (window.innerWidth < 1024) setIsSidebarOpen(false);
            openTableTab(tableId);
          }}
          onSelectDashboard={(dashId) => {
            if (window.innerWidth < 1024) setIsSidebarOpen(false);
            openDashboardTab(dashId);
          }}
          onOpenCatalog={(base, defaultTab) => {
            openCatalogTab(base, defaultTab);
          }}
          onOpenWorkspaces={() => handleSelectTab('workspaces')}
          onOpenAnalytics={() => openDashboardTab()}
          onOpenTrash={() => {
            loadTrash();
            setShowTrashModal(true);
          }}
          onOpenAudit={() => setShowAuditDrawer(true)}
          onOpenMembers={() => setShowWorkspaceMembersModal(true)}
          onOpenApiDocs={() => setShowApiTokensModal(true)}
          onOpenSnapshots={() => setShowSnapshotsModal(true)}
          onRenameBase={() => setShowBaseSettingsModal(true)}
          onCreateTable={() => setShowNewTableModal(true)}
          onCreateBase={() => handleCreateDatabaseInWorkspace(activeWorkspaceId || '')}
          onCreateSubfolder={(bId, bName, pId) => handleOpenCreateSubfolder(bId, bName, pId)}
          onInspectKpi={(code) => setInspectingKpiCode(code)}
        />

        {/* Lienzo Principal de Contenido según viewMode */}
        <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
          {viewMode === 'workspaces' && (
            <WorkspacesDashboard
              hideSidebar={true}
              workspaces={workspaces}
              activeWorkspaceId={activeWorkspaceId}
              onSelectWorkspace={setActiveWorkspaceId}
              onOpenDatabase={handleOpenDatabase}
              onOpenDashboard={(dashId) => {
                openDashboardTab(dashId);
              }}
              onOpenCatalog={(base, defaultTab) => {
                openCatalogTab(base, defaultTab);
              }}
              onCreateWorkspace={handleCreateWorkspace}
              onCreateDatabase={handleCreateDatabaseInWorkspace}
              onOpenTrash={() => {
                loadTrash();
                setShowTrashModal(true);
              }}
              onOpenAnalytics={() => openDashboardTab()}
              user={{
                name: user.name,
                email: user.email,
                role: user.role,
              }}
              onOpenUserMenu={() => setShowWorkspaceUserMenu(true)}
            />
          )}

          {viewMode === 'analytics' && (
            <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0 bg-slate-100 dark:bg-slate-900">
              <header className="min-h-11 bg-white border-b border-slate-200 px-3 flex flex-wrap items-center justify-between shrink-0 shadow-xs">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectTab('workspaces')}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-slate-200/60 rounded-md font-medium transition-colors"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    <span>Workspaces</span>
                  </button>
                  <span className="text-slate-300">/</span>
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                    <BarChart2 className="w-4 h-4 text-[#1D5BD8]" />
                    <span>Dashboards & Analítica</span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (currentTableId) {
                        openTableTab(currentTableId);
                      }
                    }}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-600 hover:text-blue-600 bg-slate-100 hover:bg-slate-200/60 rounded-md font-medium transition-colors"
                  >
                    <TableIcon className="w-3.5 h-3.5" />
                    <span>Ver Tabla Activa</span>
                  </button>
                </div>
              </header>
              <div className="flex-1 overflow-y-auto">
                <BiAnalyticsPage 
                  currentUser={user}
                  hideFolderSidebar={true}
                  onInspectKpi={(code) => setInspectingKpiCode(code)}
                  onNavigateToTable={async (targetTableIdentifier) => {
                    await openTableTab(targetTableIdentifier);
                  }}
                />
              </div>
            </div>
          )}

          {viewMode === 'catalog' && catalogContext && (
            <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0 bg-slate-50 dark:bg-slate-950">
              <AssetCatalogView
                moduleName={catalogContext.base?.name || 'Módulo de Negocio'}
                workspaceName={workspaces.find((w) => w.id === activeWorkspaceId)?.name || 'Negocios'}
                activeTab={catalogContext.defaultTab || 'indicators'}
                indicators={catalogContext.base?.subfolders?.indicators || []}
                charts={catalogContext.base?.subfolders?.charts || []}
                tables={catalogContext.base?.subfolders?.tables || []}
                dashboards={catalogContext.base?.subfolders?.dashboards || []}
                onInspectKpi={(code) => setInspectingKpiCode(code)}
                onOpenTable={async (tblIdentifier) => {
                  await openTableTab(tblIdentifier);
                }}
                onOpenDashboard={(dashId) => {
                  openDashboardTab(dashId);
                }}
                onBackToWorkspace={() => handleSelectTab('workspaces')}
                onCreateSubfolder={() => handleOpenCreateSubfolder(catalogContext.base?.id, catalogContext.base?.name)}
              />
            </div>
          )}

          {viewMode === 'database' && (
            <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0">
        {/* Top Bar / App Navigation */}
        <header className="hidden lg:flex h-12 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 items-center justify-between px-4 shrink-0 shadow-sm">
        <div className="flex items-center gap-3">
          {/* Logo y marca Yarken */}
          <div
            onClick={() => setViewMode('workspaces')}
            className="cursor-pointer hover:opacity-90 transition-opacity flex items-center"
            title="Volver a Workspaces Dashboard"
          >
            <FluxTableLogo size={26} showWordmark={true} />
          </div>

          <div className="h-4 w-px bg-line mx-2" />

          {/* Breadcrumb: Workspaces / Negocios / Base */}
          <div className="flex items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('workspaces')}
              className="flex items-center gap-1 px-2 py-1 rounded-md text-slate-500 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors font-medium"
              title="Volver al panel principal de Workspaces"
            >
              <Folder className="w-3.5 h-3.5" />
              <span>Workspaces</span>
            </button>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="text-slate-500 font-medium hidden sm:inline">
              {metadata.baseCategory || 'Negocios'}
            </span>
            <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>

            {/* Base & Categoría con Icono, Color y Tags */}
            <div
              onClick={canManage ? () => setShowBaseSettingsModal(true) : undefined}
              className="flex items-center gap-2 px-2 py-1 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer transition-colors group font-semibold text-slate-900 dark:text-white"
              title={canManage ? 'Editar metadatos, categoría, color e icono de la base' : undefined}
            >
              <div className={`p-1 rounded ${getThemeColor(metadata.baseColor).badge} flex items-center justify-center`}>
                {renderIcon(metadata.baseIcon, 'w-3.5 h-3.5')}
              </div>
              <span className="group-hover:text-blue-600 transition-colors">{metadata.baseName}</span>
              <Settings className="w-3 h-3 text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {/* Botón rápido Volver a Workspaces */}
          <button
            type="button"
            onClick={() => setViewMode('workspaces')}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-600 hover:text-blue-600 bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-md transition-colors font-medium"
            title="Ir al listado de espacios de trabajo"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Workspaces</span>
          </button>


          {/* Indicador de Sincronización */}
          <div role="status">
          {syncStatus === 'saving' && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-warn bg-warn-tint px-2 py-0.5 rounded border border-warn">
              <RefreshCw className="w-3 h-3 animate-spin" />
              <span>Guardando en PG...</span>
            </div>
          )}
          {syncStatus === 'saved' && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-ok bg-ok-tint px-2 py-0.5 rounded border border-ok">
              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
              <span>Sincronizado</span>
            </div>
          )}
          {syncStatus === 'error' && (
            <div className="flex items-center gap-1.5 text-[11px] font-mono text-error bg-error-tint px-2 py-0.5 rounded border border-error">
              <AlertCircle className="w-3 h-3 text-red-500" />
              <span>Error de red</span>
            </div>
          )}

          </div>
          {/* Botón Papelera */}
          {canEdit && <button
            type="button"
            onClick={() => {
              loadTrash();
              setShowTrashModal(true);
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-500" />
            <span>Papelera</span>
          </button>}

          {/* Menú de Usuario y Sesión (Print 1) */}
          <div className="relative">
            <button
              type="button"
              aria-label="Menú de usuario"
              onClick={() => setShowWorkspaceUserMenu(!showWorkspaceUserMenu)}
              className="flex items-center gap-2 p-1 pl-2 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-1.5 text-xs text-left hidden sm:flex">
                <span className="font-semibold text-slate-800 dark:text-white text-[11px]">
                  {user.name.split(' ')[0]}
                </span>
                <span className="text-[9px] font-mono uppercase bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-1 py-0.2 rounded font-bold">
                  {user.role}
                </span>
              </div>
              <div className="w-7 h-7 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center shadow-sm">
                {user.avatarInitials}
              </div>
            </button>
          </div>
        </div>
      </header>

      <div className="flex min-h-11 items-center gap-2 bg-surface px-3 lg:hidden">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Tabla actual</span>
          <select className="w-full min-h-11 truncate bg-surface font-bold text-ink" value={currentTableId}
            onChange={e => handleSwitchTable(e.target.value)}>
            {tablesList.map(tbl => <option key={tbl.id} value={String(tbl.legacyId ?? tbl.id)}>{tbl.name}</option>)}
            {!tablesList.length && <option value={currentTableId}>{metadata.tableName}</option>}
          </select>
        </label>
        <span className="text-xs text-ink-2" role="status">{syncStatus === 'saving' ? 'Guardando…' : syncStatus === 'error' ? 'Error de red' : 'Sincronizado'}</span>
        <button aria-label="Menú de usuario" onClick={() => setShowWorkspaceUserMenu(true)}>{user.avatarInitials}</button>
      </div>
      {/* Notion-style Tabs Bar */}
      <div className="hidden lg:flex h-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 items-center px-4 gap-2 shrink-0 overflow-x-auto">
        {tablesList.length > 0 ? (
          tablesList.map((tbl) => {
            const tableIdentifier = tbl.legacyId ? String(tbl.legacyId) : tbl.id;
            const isActive = currentTableId === tableIdentifier || currentTableId === tbl.id;
            return (
              <div
                key={tbl.id}
                onClick={() => {
                  if (!isActive) handleSwitchTable(tableIdentifier);
                }}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg cursor-pointer transition-all ${
                  isActive
                    ? 'bg-slate-100 dark:bg-slate-800 border-b-2 border-blue-600 shadow-2xs font-semibold text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 font-medium'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs">
                  {renderIcon(tbl.icon || 'table', `w-3.5 h-3.5 ${isActive ? 'text-blue-600' : 'text-slate-400'}`)}
                  <span>{tbl.name}</span>
                  {isActive && <span className="text-[10px] text-slate-400 font-mono">({rows.length})</span>}
                </div>

                {tbl.tags && tbl.tags.length > 0 && (
                  <div className="flex items-center gap-1 pl-1 hidden sm:flex">
                    {tbl.tags.slice(0, 2).map((t) => (
                      <span key={t} className="text-[9px] font-mono px-1 py-0.2 rounded bg-slate-200 dark:bg-slate-700 text-slate-500">
                        #{t}
                      </span>
                    ))}
                  </div>
                )}

                {isActive && canManage && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowBaseSettingsModal(true);
                    }}
                    className="p-0.5 text-slate-400 hover:text-slate-700 ml-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
                    title="Editar tabla, icono o tags"
                  >
                    <Settings className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })
        ) : (
          <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800 px-3 py-1.5 rounded-lg border-b-2 border-blue-600 shadow-2xs">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
              {renderIcon(metadata.tableIcon, 'w-3.5 h-3.5 text-blue-600')}
              <span>{metadata.tableName}</span>
              <span className="text-[10px] text-slate-400 font-mono">({rows.length})</span>
            </div>
            <button
              type="button"
              onClick={canManage ? () => setShowBaseSettingsModal(true) : undefined}
              className="p-0.5 text-slate-400 hover:text-slate-700 ml-1 rounded hover:bg-slate-200 dark:hover:bg-slate-700"
            >
              <Settings className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Botón "+ Nueva Tabla" */}
        {canManage && <button
          type="button"
          onClick={() => setShowNewTableModal(true)}
          className="flex items-center gap-1 px-2.5 py-1 text-xs text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors border border-dashed border-slate-300 dark:border-slate-700 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Nueva Tabla</span>
        </button>}
      </div>

      {/* Views & Controls Header */}
      <div ref={toolbar} className="table-toolbar relative z-30 min-w-0 py-2 px-3 border-b border-line bg-surface text-ink flex flex-col gap-2 shrink-0 shadow-2xs [&>div>div>button]:min-h-11 [&>div>button]:min-h-11">
        {/* View Switcher Dropdown (Print 1 & Issue #26/#27/#47) */}
        <div className="flex items-center gap-1.5">
          <div className="relative z-40 min-w-0 md:flex-1">
            <nav aria-label="Vistas guardadas" className="flex min-w-0 gap-1 overflow-x-auto">
              {(savedGrid.selected ? savedGrid.views : [null, ...savedGrid.views]).map(view =>
                view && view.id !== savedGrid.selected?.id ? (
                  <button key={view.id} disabled={savedGrid.saving} onClick={() => { savedGrid.select(view); setPanel(null); }}
                    className="hidden min-h-11 shrink-0 whitespace-nowrap rounded-lg px-3 text-xs hover:bg-surface-sunken md:block">
                    {view.name}{view.scope === 'personal' && ' · Personal'}{view.isDefault && ' ★'}
                  </button>
                ) : (
                  <button
                    key={view?.id ?? 'base'}
                    type="button"
                    aria-current="page"
                    aria-haspopup="dialog" aria-expanded={panel === 'ViewPicker'}
                    disabled={savedGrid.saving}
                    onClick={() => {
                      setViewSearch('');
                      toggle('ViewPicker');
                    }}
                    className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border border-accent bg-accent/5 px-3 text-xs font-semibold text-accent"
                  >
                    {activeView === 'grid' && <LayoutGrid className="w-3.5 h-3.5 text-blue-600" />}
                    {activeView === 'kanban' && <KanbanIcon className="w-3.5 h-3.5 text-blue-600" />}
                    {activeView === 'calendar' && <CalendarIcon className="w-3.5 h-3.5 text-blue-600" />}
                    {activeView === 'form' && <FileText className="w-3.5 h-3.5 text-blue-600" />}
                    <span className="max-w-16 md:max-w-64 truncate">{savedGrid.selected?.name ?? (activeView === 'grid' ? activeCustomViewName : { form: 'Formulario', calendar: 'Calendario', kanban: 'Kanban' }[activeView])}</span>
                    <ChevronDown className="w-3 h-3 text-slate-400" />
                  </button>
                )
              )}
            </nav>

            {panel === 'ViewPicker' && (
              <div
                data-toolbar-popover role="dialog" aria-label="Vistas guardadas" className="absolute left-0 top-full mt-1.5 max-h-[60vh] overflow-y-auto w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl py-2 z-50 text-xs backdrop-none"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-3 pb-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder="Buscar vistas"
                      aria-label="Buscar vistas guardadas"
                      value={viewSearch}
                      onChange={(event) => setViewSearch(event.target.value)}
                      className="w-full pl-7 pr-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs text-slate-800 dark:text-slate-200 outline-none"
                    />
                  </div>
                </div>

                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Vistas guardadas
                </div>

                {savedGrid.views.filter((view) => view.name.toLowerCase().includes(viewSearch.trim().toLowerCase())).map((view) => (
                  <button
                    key={view.id}
                    type="button"
                    className="flex w-full items-center justify-between px-3 py-2 text-left text-ink hover:bg-surface-sunken"
                    onClick={() => {
                      savedGrid.select(view);
                      setPanel(null);
                    }}
                  >
                    {view.name}{view.scope === 'personal' && ' · Personal'}{view.isDefault && ' ★'}
                    {savedGrid.selected?.id === view.id && <Check className="h-4 w-4 text-accent" />}
                  </button>
                ))}
                <ViewActions grid={savedGrid} canEdit={canEdit} canPublish={tableAccess?.canPublish} menu close={() => setPanel(null)} />

                {/* Vista 1: Todos los Servicios */}
                <button
                  type="button"
                  onClick={() => {
                    savedGrid.select(null);
                    setPanel(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors text-left ${
                    !savedGrid.selected && activeCustomViewName === 'Todos los Servicios' && activeView === 'grid'
                      ? 'font-bold text-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <LayoutGrid className="w-4 h-4 text-slate-500" />
                    <span>Todos los Servicios</span>
                  </div>
                  {!savedGrid.selected && activeCustomViewName === 'Todos los Servicios' && activeView === 'grid' && (
                    <Check className="w-4 h-4 text-blue-600" />
                  )}
                </button>

                {/* Vista 2: Operaciones & Recursos */}
                <button
                  type="button"
                  onClick={() => {
                    savedGrid.select(null);
                    showOperations();
                    setPanel(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors text-left ${
                    !savedGrid.selected && activeCustomViewName === 'Operaciones & Recursos' && activeView === 'grid'
                      ? 'font-bold text-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <LayoutGrid className="w-4 h-4 text-slate-500" />
                    <span>Operaciones & Recursos</span>
                  </div>
                  {!savedGrid.selected && activeCustomViewName === 'Operaciones & Recursos' && activeView === 'grid' && (
                    <Check className="w-4 h-4 text-blue-600" />
                  )}
                </button>

                <div className="h-px bg-slate-200 dark:bg-slate-800 my-1" />

                <div className="px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Tipo de vista
                </div>

                {[
                  { id: 'grid', label: 'Cuadrícula', icon: LayoutGrid },
                  { id: 'form', label: 'Formulario', icon: FileText },
                  { id: 'kanban', label: 'Kanban', icon: KanbanIcon },
                  { id: 'calendar', label: 'Calendario', icon: CalendarIcon },
                ].map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setActiveView(v.id as SavedGridView['type']);
                      setPanel(null);
                    }}
                    className="w-full flex items-center justify-between px-3 py-1.5 hover:bg-surface-sunken transition-colors text-left text-ink"
                  >
                    <div className="flex items-center gap-2">
                      <v.icon className="w-3.5 h-3.5 text-ink-3" />
                      <span>{v.label}</span>
                    </div>
                    {activeView === v.id && <Check className="w-3 h-3 text-accent" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="relative">
            <button className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-xs" aria-haspopup="dialog" aria-expanded={panel === 'Vista'} onClick={() => toggle('Vista')}>
              <Palette size={14} /> Vista
            </button>
            {panel === 'Vista' && <div data-toolbar-popover role="dialog" aria-label="Opciones de vista" className="absolute max-sm:-left-20 sm:right-0 top-full z-50 mt-1 w-60 space-y-3 rounded-xl border border-line bg-surface p-3 text-xs text-ink shadow-xl">
                {(activeView === 'kanban' || activeView === 'calendar') && <label className="block">
                  {activeView === 'kanban' ? 'Agrupar tarjetas por' : 'Campo de fecha'}
                  <select className="block w-full bg-surface p-2" value={(activeView === 'kanban' ? stackField : dateField) ?? ''}
                    onChange={e => activeView === 'kanban' ? setKanban({ stackFieldId: e.target.value }) : setCalendar({ dateFieldId: e.target.value })}>
                    {columns.filter(c => c.type === (activeView === 'kanban' ? 'select' : 'date')).map(c =>
                      <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>}
                <div className="text-[10px] font-bold text-ink-3 uppercase tracking-wider">
                  Colores de Fila
                </div>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-ink">Reglas condicionales</span>
                  <input
                    type="checkbox"
                    checked={conditionalFormatting}
                    onChange={(e) => setConditionalFormatting(e.target.checked)}
                    className="w-4 h-4 rounded text-accent"
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="font-medium text-ink">Filas intercaladas (Zebra)</span>
                  <input
                    type="checkbox"
                    checked={zebraStriping}
                    onChange={(e) => setZebraStriping(e.target.checked)}
                    className="w-4 h-4 rounded text-accent"
                  />
                </label>
                <div className="px-3 py-1 text-[10px] font-bold text-ink-3 border-b border-line uppercase tracking-wider">
                  Altura de Fila
                </div>
                {[
                  { id: 'compact', label: 'Compacto (28px)' },
                  { id: 'medium', label: 'Simple / Medio (36px)' },
                  { id: 'tall', label: 'Ampliado (56px)' },
                ].map((h) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => {
                      setRowHeight(h.id as any);
                      setPanel(null);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 hover:bg-surface-sunken text-left ${
                      rowHeight === h.id ? 'font-bold text-accent bg-accent/5' : ''
                    }`}
                  >
                    <span>{h.label}</span>
                    {rowHeight === h.id && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
            </div>}
          </div>
          <button type="button" className="ml-auto rounded-lg border border-line px-3 py-2 text-xs"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(location.href);
                setNotice(fitsLink(JSON.stringify({ v: 1, ...config.filters })) ? 'Enlace copiado. Requiere acceso a la tabla.' : 'Enlace copiado sin filtros de más de 2 KB.');
              } catch { setNotice('Copia la dirección desde el navegador.'); }
            }}>Copiar enlace</button>
        </div>

        <div className="flex items-center gap-1 text-xs">
          {/* Popover Filtros */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="dialog" aria-expanded={panel === 'Filter'}
              onClick={() => toggle('Filter')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors shadow-2xs ${
                filters.length > 0
                  ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-300 font-semibold'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="max-xl:sr-only">Filtro {filters.length > 0 ? `(${filters.length})` : ''}</span>
            </button>
            {panel === 'Filter' && (
              <FilterPopover
                columns={columns}
                filters={filters}
                op={filterOp}
                onOpChange={setFilterOp}
                onFiltersChange={setFilters}
                onClose={() => setPanel(null)}
              />
            )}
          </div>

          {/* Popover Ordenamiento */}
          <div className="relative hidden md:block">
            <button
              type="button"
              aria-haspopup="dialog" aria-expanded={panel === 'Sort'}
              onClick={() => toggle('Sort')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors shadow-2xs ${
                sorts.length > 0
                  ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-300 font-semibold'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span className="max-xl:sr-only">Ordenar {sorts.length > 0 ? `(${sorts.length})` : ''}</span>
            </button>
            {panel === 'Sort' && (
              <SortPopover
                columns={columns}
                sorts={sorts}
                onSortsChange={setSorts}
                onClose={() => setPanel(null)}
              />
            )}
          </div>

          {/* Popover Agrupar (Group By) - Issue #26 */}
          <div className="relative hidden md:block">
            <button
              type="button"
              aria-haspopup="dialog" aria-expanded={panel === 'Group'}
              onClick={() => toggle('Group')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors shadow-2xs ${
                groupByColumnId
                  ? 'bg-accent/10 border-accent/40 text-accent font-semibold'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span className="max-xl:sr-only">Agrupar {groupByColumnId ? `(1)` : ''}</span>
            </button>
            {panel === 'Group' && (
              <div
                data-toolbar-popover role="dialog" aria-label="Agrupar registros" className="absolute left-0 top-full mt-1.5 w-56 bg-surface border border-line rounded-xl shadow-xl py-1.5 z-50 text-xs font-medium text-ink"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-3 py-1 text-[10px] font-bold text-ink-3 border-b border-line uppercase tracking-wider">
                  Agrupar por columna
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setGroupByColumnId(null);
                    setPanel(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-1.5 hover:bg-surface-sunken text-left ${
                    !groupByColumnId ? 'font-bold text-accent bg-accent/5' : ''
                  }`}
                >
                  <span>Sin agrupar</span>
                  {!groupByColumnId && <Check className="w-3.5 h-3.5" />}
                </button>
                <div className="h-px bg-line my-1" />
                {columns.map((col) => (
                  <button
                    key={col.id}
                    type="button"
                    onClick={() => {
                      setGroupByColumnId(col.id);
                      setPanel(null);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-1.5 hover:bg-surface-sunken text-left ${
                      groupByColumnId === col.id ? 'font-bold text-accent bg-accent/5' : ''
                    }`}
                  >
                    <span className="truncate">{col.name}</span>
                    {groupByColumnId === col.id && <Check className="w-3.5 h-3.5" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Popover Ocultar/Mostrar Campos */}
          <div className="relative hidden md:block">
            <button
              type="button"
              aria-haspopup="dialog" aria-expanded={panel === 'Fields'}
              onClick={() => toggle('Fields')}
              className={`flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-md border transition-colors shadow-2xs ${
                hiddenFieldIds.length > 0
                  ? 'bg-blue-50 border-blue-200 text-blue-700 dark:bg-blue-950/60 dark:border-blue-800 dark:text-blue-300 font-semibold'
                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="max-xl:sr-only">Campos {hiddenFieldIds.length > 0 ? `(${visibleColumns.length}/${columns.length})` : ''}</span>
            </button>
            {panel === 'Fields' && (
              <FieldsPopover
                columns={orderedColumns}
                onMove={(index, offset) => {
                  const ids = orderedColumns.map(c => c.id);
                  ids.splice(index + offset, 0, ids.splice(index, 1)[0]);
                  setFieldOrder(ids);
                }}
                onResize={(id, width) => setFieldWidths(prev => ({ ...prev, [id]: width }))}
                hiddenFieldIds={hiddenFieldIds}
                onToggleHidden={(id) =>
                  setHiddenFieldIds((prev) =>
                    prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
                  )
                }
                onShowAll={() => setHiddenFieldIds([])}
                onHideAll={() =>
                  setHiddenFieldIds(columns.filter((c) => !c.isPrimary).map((c) => c.id))
                }
                onClose={() => setPanel(null)}
              />
            )}
          </div>

          {/* Búsqueda rápida */}
          <div className="relative min-w-0 ml-auto">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              aria-label="Buscar registros" placeholder="Buscar…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-white focus:outline-none focus:ring-1 focus:ring-blue-500 w-full max-w-44 min-h-11 transition-all"
            />
          </div>

          <div className="relative">
            <button aria-haspopup="dialog" aria-expanded={panel === 'Más'} className="flex items-center gap-1 rounded-lg border border-line px-3 py-2" onClick={() => toggle('Más')}>
              <MoreHorizontal size={16} /> Más
            </button>
            {panel === 'Más' && (
              <div data-toolbar-popover role="dialog" aria-label="Más acciones" className="absolute right-0 top-full z-50 mt-1 grid max-h-[55vh] overflow-y-auto w-48 gap-1 rounded-xl border border-line bg-surface p-2 shadow-xl [&>button]:min-h-9"
                onClick={() => setPanel(null)}>
                <p className="p-2 text-xs text-ink-3 md:hidden">Configuración de campos, fórmulas, webhooks, iCal e importación: disponible en escritorio.</p>
                <button type="button" onClick={() => void loadData()} className="flex items-center gap-2 rounded p-2 text-ink"><RefreshCw size={14} />Actualizar registros</button>
                {/* Botón "+ Columna" */}
                {canEdit && <button
                  type="button"
                  onClick={() => setShowNewFieldModal(true)}
                  className="max-md:hidden flex items-center gap-1 px-2.5 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/80 shadow-2xs font-medium"
                  title="Agregar una nueva columna a la tabla"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Columna</span>
                </button>}

                {/* Botón Feed iCal (Activo en vista Calendario) */}
                {activeView === 'calendar' && (
                  <button
                    type="button"
                    onClick={() => setShowIcalModal(true)}
                    className="max-md:hidden flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors shadow-2xs"
                  >
                    <Rss className="w-3.5 h-3.5" />
                    <span>Suscribir al calendario</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleExportCSV}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60 rounded-md transition-colors shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>CSV</span>
                </button>

                {/* Botón Webhooks para n8n */}
                {canManage && <button
                  type="button"
                  onClick={() => setShowWebhooksModal(true)}
                  className="max-md:hidden flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900 border border-indigo-200 dark:border-indigo-800 rounded-md transition-colors shadow-2xs"
                  title="Configurar Webhooks salientes a n8n"
                >
                  <Webhook className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Webhooks</span>
                </button>}

                {/* Botón Snapshots de Tabla */}
                {canManage && <button
                  type="button"
                  onClick={() => setShowSnapshotsModal(true)}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900 border border-emerald-200 dark:border-emerald-800 rounded-md transition-colors shadow-2xs"
                  title="Historial de Snapshots y Rollback"
                >
                  <History className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copias de seguridad</span>
                </button>}

                {/* Botón Comentarios de Tabla (Issue #28) */}
                <button
                  type="button"
                  onClick={() => {
                    setActiveCommentTarget({
                      type: 'table',
                      id: currentTableId,
                      title: metadata.tableName,
                    });
                    setShowCommentsDrawer(true);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/60 rounded-md transition-colors shadow-2xs"
                  title="Abrir panel de comentarios de la tabla"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-accent" />
                  <span>Comentarios</span>
                </button>

              </div>
            )}
          </div>
          {canEdit && <button
            type="button"
            data-new-record
            onClick={() => handleAddRow(window.innerWidth < 768)}
            className="max-md:fixed max-md:bottom-[calc(5rem+env(safe-area-inset-bottom))] max-md:right-4 max-md:z-30 flex shrink-0 items-center gap-1.5 px-3 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors shadow-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nueva fila</span>
          </button>}
        </div>
      </div>

      <ViewActions key={savedGrid.selected?.id ?? 'grid'} grid={savedGrid} canEdit={canEdit} close={() => setPanel(null)} />
      {savedGrid.status && <p role="status" className="px-4 py-2 text-sm text-ink">{savedGrid.status}</p>}
      {filters.some(f => !columns.some(c => c.id === f.fieldId)) &&
        <p role="status" className="bg-amber-50 p-2 text-xs text-amber-900">Filtro inválido. Se ignoraron los campos que ya no existen.</p>}
      {filters.length > 0 && <div className="flex shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-line bg-surface px-4 py-2 text-xs">
        {filters.map(filter => <button key={filter.id} className="rounded-full bg-blue-50 px-3 py-1 text-blue-900"
          onClick={() => setFilters(filters.filter(f => f.id !== filter.id))}>
          {filter.fieldId} {filter.value} ×
        </button>)}
        <button onClick={() => setFilters([])}>Limpiar</button>
      </div>}
      {notice && <button className="bg-amber-50 text-amber-900 text-sm p-2" onClick={() => setNotice('')}>{notice} · Cerrar</button>}
      {/* Main Content Area */}
      <main className="flex-1 overflow-auto p-4" onTouchStart={e => startGesture(e, 'records')}
        onTouchCancel={() => { touchOrigin.current = null; }}
        onTouchEnd={e => { if (endGesture(e, 'records') === 'refresh') void loadData(); }}>
        {isLoading ? (
          <div className="flex items-center justify-center h-64 gap-2 text-slate-400 text-xs font-mono">
            <RefreshCw className="w-4 h-4 animate-spin text-blue-500" />
            <span>Cargando registros…</span>
          </div>
        ) : loadError ? <div role="alert" className="rounded-xl border border-line bg-surface p-6">
          <p>No se pudieron cargar los registros.</p>
          <button onClick={() => void loadData()} className="min-h-11 font-semibold text-accent">Reintentar</button>
        </div> : (
          <>
            {activeView === 'grid' && !processedRows.length && <div className="rounded-xl border border-line bg-surface p-6 text-center text-sm">
              {rows.length ? <><p>No hay registros con estos filtros.</p><button className="text-accent" onClick={() => { setFilters([]); setSearchQuery(''); }}>Limpiar filtros</button></> :
                <><p>No hay registros.</p>{canEdit && <button className="text-accent" onClick={() => handleAddRow(window.innerWidth < 768)}>Nueva fila</button>}</>}
            </div>}
            {activeView === 'grid' && <>
              {isPhone ? <MobileRecords columns={visibleColumns} rows={processedRows} open={setSelectedRecord} /> :
              <div className="max-w-full">
                <DataGrid
                  columns={visibleColumns}
                  rows={processedRows}
                  highlightRules={conditionalFormatting}
                  zebraStriping={zebraStriping}
                  rowHeight={rowHeight}
                  groupByColumnId={groupByColumnId}
                  onCellChange={canEdit ? handleCellChange : undefined}
                  onRowSelect={(row) => void openRecord(row)}
                  onAddRow={canEdit ? () => handleAddRow() : undefined}
                  onFilterByColumn={(colId) => {
                    setFilters((prev) => [
                      ...prev.filter((f) => f.fieldId !== colId),
                      { id: `flt_${Date.now()}`, fieldId: colId, operator: 'contains', value: '' },
                    ]);
                    setPanel('Filter');
                  }}
                  onSortByColumn={(colId, dir) => {
                    setSorts([{ id: `srt_${Date.now()}`, fieldId: colId, direction: dir }]);
                  }}
                  onHideColumn={(colId) => {
                    setHiddenFieldIds((prev) => [...prev, colId]);
                  }}
                  onEditColumn={canEdit ? (col) => {
                    setEditingColumn(col);
                    setShowNewFieldModal(true);
                  } : undefined}
                  onDuplicateColumn={canEdit ? async (col) => {
                    try {
                      await handleCreateField({ name: col.name + ' (Copia)', type: col.type, options: col.options, width: col.width });
                    } catch {
                      setSyncStatus('error');
                    }
                  } : undefined}
                  onDeleteColumn={canManage ? async (colId) => {
                    const col = columns.find(c => c.id === colId);
                    if (!col?.fieldId || !confirm(`¿Eliminar el campo «${col.name}»?`)) return;
                    try {
                      const res = await fetch(`/api/database/fields/${col.fieldId}`, { method: 'DELETE' });
                      if (res.ok) await loadData();
                      else setSyncStatus('error');
                    } catch {
                      setSyncStatus('error');
                    }
                  } : undefined}
                />
              </div>}
            </>}

            {/* VISTA KANBAN CON DRAG & DROP (Issue #27) */}
            {activeView === 'kanban' && (
              <div className="flex gap-4 overflow-x-auto pb-4 h-full select-none">
                {columns
                  .find((c) => c.id === stackField)
                  ?.options?.options?.map((opt: any) => {
                    const columnRows = processedRows.filter((r) => stackField && r.data[stackField] === opt.id);
                    const totalFob = columnRows.reduce((acc, r) => acc + (Number(r.data['Inversión FOB']) || 0), 0);

                    return (
                      <div
                        key={opt.id}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const rowId = e.dataTransfer.getData('text/plain');
                          if (rowId) {
                            if (stackField && canEdit) handleCellChange(rowId, stackField, opt.id);
                          }
                        }}
                        className="w-72 shrink-0 flex flex-col bg-surface border border-line rounded-2xl p-3 shadow-2xs"
                      >
                        {/* Header de Columna Kanban */}
                        <div className="flex items-center justify-between mb-3 px-1">
                          <Badge label={opt.value} colorId={opt.color} />
                          <span className="text-xs font-mono font-semibold text-ink-3">
                            {columnRows.length}
                          </span>
                        </div>

                        {/* Tarjetas Drag & Drop */}
                        <div className="flex-1 space-y-2.5 overflow-y-auto">
                          {columnRows.map((r) => (
                            <div
                              key={r.id}
                              draggable={canEdit}
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/plain', r.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onClick={() => void openRecord(r)}
                              className="p-3 bg-surface rounded-xl border border-line shadow-2xs hover:shadow-md hover:border-accent transition-all cursor-grab active:cursor-grabbing space-y-2"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-mono text-xs font-bold text-ink">
                                  {r.data['Código Contenedor']}
                                </span>
                                <Rating value={Number(r.data['Calificación Naviera'])} readOnly />
                              </div>

                              <div className="flex items-center justify-between text-xs font-mono">
                                <span className="text-ink-3">Inversión FOB:</span>
                                <span className="font-semibold text-ok">
                                  {formatCurrency(r.data['Inversión FOB'], { currencySymbol: 'US$', precision: 2 }).formattedText}
                                </span>
                              </div>

                              <div>
                                <div className="flex justify-between text-[11px] text-ink-3 mb-1">
                                  <span>Avance:</span>
                                  <span>{r.data['Avance Logístico']}%</span>
                                </div>
                                <ProgressBar value={Number(r.data['Avance Logístico'])} showText={false} />
                              </div>

                              <div className="pt-1 border-t border-line flex justify-between text-[11px] text-ink-3">
                                <span>Arribo:</span>
                                <span className="font-mono">{formatDate(r.data['Fecha Estimada Arribo'])}</span>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Footer de Totales por Columna */}
                        <div className="mt-3 pt-2.5 border-t border-line flex justify-between text-xs font-mono text-ink-3 px-1">
                          <span>Total FOB:</span>
                          <span className="font-bold text-ink">
                            {formatCurrency(totalFob, { currencySymbol: 'US$', precision: 0 }).formattedText}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            {/* VISTA CALENDARIO MULTIESCALA (Issue #27) */}
            {activeView === 'calendar' && (
              <div className="h-[calc(100vh-180px)]">
                <CalendarView
                  rows={processedRows}
                  key={dateField}
                  dateFieldId={dateField}
                  titleFieldId={columns.find(c => c.isPrimary)?.id ?? columns[0]?.id}
                  onSelectRecord={(row) => void openRecord(row)}
                  onAddRecord={canEdit ? () => handleAddRow() : undefined}
                />
              </div>
            )}

            {/* VISTA FORMULARIO CON TEXTO DE AYUDA (HELP TEXT) (Issue #27) */}
            {activeView === 'form' && (
              <div className="max-w-xl mx-auto bg-surface border border-line rounded-2xl p-6 shadow-sm space-y-5">
                <div>
                  <h2 className="text-base font-bold text-ink">
                    Registro de {metadata.tableName}
                  </h2>
                  <p className="text-xs text-ink-2 mt-1">
                    Formulario schema-driven con validación de tipos y textos de ayuda.
                  </p>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await handleAddRow();
                    setActiveView('grid');
                  }}
                  className="space-y-4 text-xs"
                >
                  {columns.map((col) => {
                    const helpTexts: Record<string, string> = {
                      'Código Contenedor': 'Identificador único estándar ISO 6346 (4 letras + 6 dígitos).',
                      'Estado Embarque': 'Seleccione la fase operativa actual en la cadena logística.',
                      'Inversión FOB': 'Valor total en dólares americanos sin flete ni seguro.',
                      'Costo Final Puesto': 'Costo nacionalizado puesto en bodega central.',
                      'Avance Logístico': 'Porcentaje estimado de completitud de la ruta.',
                      'Calificación Naviera': 'Puntuación de 1 a 5 estrellas para la empresa de transporte.',
                      'Fecha Estimada Arribo': 'Fecha tentativa de descarga en puerto de destino.',
                    };

                    const help = helpTexts[col.name] || `Ingrese el valor para el campo ${col.name}.`;

                    return (
                      <div key={col.id} className="space-y-1">
                        <label className="block font-semibold text-ink">
                          {col.name} {col.isPrimary && <span className="text-danger">*</span>}
                        </label>
                        
                        {col.type === 'select' ? (
                          <select className="w-full px-3 py-2 rounded-xl border border-line bg-surface-sunken text-xs text-ink outline-none focus:ring-2 focus:ring-accent">
                            {col.options?.options?.map((o: any) => (
                              <option key={o.id} value={o.id}>{o.value}</option>
                            ))}
                          </select>
                        ) : col.type === 'date' ? (
                          <input
                            type="date"
                            defaultValue={new Date().toISOString().split('T')[0]}
                            className="w-full px-3 py-2 rounded-xl border border-line bg-surface-sunken text-xs text-ink outline-none focus:ring-2 focus:ring-accent"
                          />
                        ) : col.type === 'number' || col.type === 'currency' ? (
                          <input
                            type="number"
                            placeholder={col.type === 'currency' ? '$ 0.00' : '0'}
                            className="w-full px-3 py-2 rounded-xl border border-line bg-surface-sunken text-xs text-ink outline-none focus:ring-2 focus:ring-accent"
                          />
                        ) : (
                          <input
                            type="text"
                            required={col.isPrimary}
                            placeholder={`ej. Valor para ${col.name}`}
                            className="w-full px-3 py-2 rounded-xl border border-line bg-surface-sunken text-xs text-ink outline-none focus:ring-2 focus:ring-accent"
                          />
                        )}

                        {/* Texto de Ayuda / Descripción */}
                        <p className="text-[11px] text-ink-3">
                          {help}
                        </p>
                      </div>
                    );
                  })}

                  <div className="pt-2">
                    {canEdit && <button
                      type="submit"
                      className="w-full py-2.5 px-4 bg-accent hover:bg-accent-strong text-white font-semibold rounded-xl shadow-sm transition-colors"
                    >
                      Guardar y Crear Registro
                    </button>}
                  </div>
                </form>
              </div>
            )}

          </>
        )}
      </main>

      {/* Drawer Lateral de Detalle con Notas Markdown tipo Notion */}
      {selectedRecord && (
        <div role={isPhone ? 'dialog' : 'region'} aria-modal={isPhone || undefined} aria-label="Detalle del registro"
          onTouchStart={e => startGesture(e, 'detail')} onTouchCancel={() => { touchOrigin.current = null; }}
          onTouchEnd={e => { if (endGesture(e, 'detail') === 'back') void openRecord(null); }}
          onKeyDown={event => {
            if (!isPhone || event.key !== 'Tab') return;
            const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')).filter(element => element.getClientRects().length > 0);
            if (event.shiftKey && document.activeElement === controls[0]) {
              event.preventDefault();
              controls.at(-1)?.focus();
            } else if (!event.shiftKey && document.activeElement === controls.at(-1)) {
              event.preventDefault();
              controls[0]?.focus();
            }
          }}
          className="record-drawer fixed inset-y-0 right-0 w-full md:w-96 bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl z-50 flex flex-col p-5 overflow-y-auto">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <div>
              <span className="text-[10px] font-mono text-slate-400 uppercase">Detalle del Registro</span>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white line-clamp-2">
                {String(selectedRecord.data[columns[0]?.id] || selectedRecord.data['nombre'] || selectedRecord.data['Código Contenedor'] || selectedRecord.id)}
              </h3>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setActiveCommentTarget({
                    type: 'row',
                    id: selectedRecord.id,
                    title: `Fila ${selectedRecord.data['Código Contenedor'] || selectedRecord.id}`,
                  });
                  setShowCommentsDrawer(true);
                }}
                title="Comentarios de este registro"
                className="p-1 rounded-md text-accent hover:bg-accent/10 transition-colors"
              >
                <MessageSquare className="w-4 h-4" />
              </button>
              {canEdit && <button
                type="button"
                onClick={() => handleDeleteRow(selectedRecord.id)}
                title="Mover a la papelera"
                className="p-1 rounded-md text-red-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-4 h-4" />
              </button>}
              <button
                type="button"
                aria-label="Cerrar registro"
                onClick={() => void openRecord(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="py-4 space-y-4 flex-1">
            <p role="status" className="text-sm text-ink-2">{syncStatus === 'saving' ? 'Guardando…' : syncStatus === 'error' ? 'Error al guardar. Revisa la conexión.' : 'Sincronizado'}</p>
            {(() => {
              const allImgs: string[] = [];
              for (const c of columns) {
                for (const u of extractImageUrls(selectedRecord.data[c.id], c.name)) {
                  if (!allImgs.includes(u)) allImgs.push(u);
                }
              }
              const rowTitle = String(selectedRecord.data[columns[0]?.id] || selectedRecord.data['nombre'] || 'Producto');
              return <DrawerImageGallery urls={allImgs} title={rowTitle} />;
            })()}

            {isPhone && canEdit && <div className="space-y-4">
              {columns.filter(c => c.type !== 'formula').map(c => <RecordField key={selectedRecord.id + ':' + c.id + ':' + String(selectedRecord.data[c.id])}
                column={c} value={selectedRecord.data[c.id]} save={value => handleCellChange(selectedRecord.id, c.id, value, selectedRecord)} />)}
            </div>}
            <div className="space-y-2.5 text-xs">
              {columns.filter(c => !isPhone || !canEdit || c.type === "formula" || extractImageUrls(selectedRecord.data[c.id], c.name).length > 0 || isWebUrl(selectedRecord.data[c.id])).map((c: any) => {
                const val = selectedRecord.data[c.id];
                if (val === null || val === undefined || val === '') return null;
                if (extractImageUrls(val, c.name).length > 0) return null;
                if (c.name === 'content_hash' || c.name === 'variantes_json') return null;

                let rendered: React.ReactNode = <span className="text-slate-700 dark:text-slate-200 break-words whitespace-pre-wrap">{String(val)}</span>;
                if (c.type === 'number') {
                  rendered = <span className="font-mono">{formatNumber(val, c.options?.format)}</span>;
                } else if (c.type === 'currency') {
                  const { formattedText } = formatCurrency(val, c.options);
                  rendered = <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">{formattedText}</span>;
                } else if (c.type === 'select') {
                  const opt = c.options?.options?.find((o: any) => o.id === val || o.value === val);
                  rendered = opt ? <Badge label={opt.value} colorId={opt.color} /> : <span>{String(val)}</span>;
                } else if (c.type === 'boolean') {
                  rendered = <span className="font-mono">{val ? 'Sí' : 'No'}</span>;
                } else if (c.type === 'progress') {
                  rendered = <ProgressBar value={Number(val)} />;
                } else if (c.type === 'rating') {
                  rendered = <Rating value={Number(val)} readOnly />;
                } else if (isWebUrl(val)) {
                  rendered = (
                    <a href={String(val).trim()} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline break-all">
                      Abrir enlace
                    </a>
                  );
                }

                const isLong = String(val).length > 70 || c.name === 'descripcion' || c.name === 'variantes_resumen';
                return (
                  <div key={c.id} className={"py-1.5 border-b border-slate-100 dark:border-slate-800 " + (isLong ? "space-y-1" : "flex justify-between gap-3 items-start")}>
                    <span className="text-slate-400 shrink-0">{c.name}:</span>
                    <div className={isLong ? 'text-slate-700 dark:text-slate-200 leading-relaxed' : 'text-right min-w-0'}>
                      {rendered}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Canvas de Notas Markdown tipo Notion */}
            <div className="pt-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-white mb-2">
                <FileText className="w-3.5 h-3.5 text-blue-500" />
                <span>Notas y Bitácora (Markdown)</span>
              </div>
              <textarea
                aria-label="Notas y bitácora"
                readOnly={!canEdit}
                rows={6}
                maxLength={100000}
                placeholder={canEdit ? 'Escribe notas sobre este registro…' : 'Sin notas'}
                value={notes.dirty(selectedRecord.id)
                  ? notes.get(selectedRecord.id)!.draft
                  : selectedRecord.content ?? ''}
                onChange={(e) => notes.edit(selectedRecord.id, currentTableId, e.target.value, selectedRecord.content ?? '')}
                onBlur={() => void notes.flush(selectedRecord.id)}
                className="w-full text-base md:text-xs font-mono p-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 focus:outline-none focus:ring-1 focus:ring-blue-500 text-slate-700 dark:text-slate-200 placeholder:text-slate-400"
              />
              <p role="status" aria-label="Estado de las notas" className="text-[11px] text-ink-2">
                {notes.get(selectedRecord.id)?.status === 'saving' && 'Guardando…'}
                {notes.get(selectedRecord.id)?.status === 'saved' && 'Guardado'}
                {notes.get(selectedRecord.id)?.status === 'error' && <>
                  {notes.get(selectedRecord.id)?.message} ·{' '}
                  <button type="button" onClick={() => void notes.flush(selectedRecord.id)} className="min-h-11 font-semibold text-accent">Reintentar</button>
                </>}
              </p>
            </div>

            {/* Trazabilidad y Auditoría de Agentes */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-700 dark:text-slate-300">Trazabilidad de Agentes</span>
                <span className="font-mono text-[10px] text-slate-400">v{selectedRecord.version}</span>
              </div>
              
              {/* Creado por */}
              <div className="p-2 rounded-lg bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/60 space-y-0.5">
                <div className="flex items-center justify-between text-[10px] text-purple-600 font-semibold uppercase">
                  <span>🤖 Origen / Ingesta:</span>
                  <span>{selectedRecord.actorLineage?.createdBy?.timestamp ? new Date(selectedRecord.actorLineage.createdBy.timestamp).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '14:20'}</span>
                </div>
                <div className="font-semibold text-purple-900 dark:text-purple-200 truncate">
                  {selectedRecord.actorLineage?.createdBy?.name 
                    ? `${selectedRecord.actorLineage.createdBy.actor}: ${selectedRecord.actorLineage.createdBy.name}` 
                    : selectedRecord.createdBy || 'agent: Antigravity (Gemini 2.5 Flash)'}
                </div>
              </div>

              {/* Modificado por */}
              <div className="p-2 rounded-lg bg-amber-50/60 dark:bg-amber-950/30 border border-amber-200/60 space-y-0.5">
                <div className="flex items-center justify-between text-[10px] text-amber-600 font-semibold uppercase">
                  <span>🧠 Edición / Normalización:</span>
                  <span>{selectedRecord.actorLineage?.updatedBy?.timestamp ? new Date(selectedRecord.actorLineage.updatedBy.timestamp).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }) : '15:10'}</span>
                </div>
                <div className="font-semibold text-amber-900 dark:text-amber-200 truncate">
                  {selectedRecord.actorLineage?.updatedBy?.name 
                    ? `${selectedRecord.actorLineage.updatedBy.actor}: ${selectedRecord.actorLineage.updatedBy.name}` 
                    : selectedRecord.updatedBy || 'agent: Antigravity (Gemini 2.5 Flash)'}
                </div>
              </div>

              {/* Botón Ver Historial */}
              {canManage && <button
                type="button"
                onClick={() => setShowAuditDrawer(true)}
                className="w-full mt-2 py-1.5 px-2 bg-blue-50 hover:bg-blue-100 text-[#1D5BD8] rounded-md font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors border border-blue-200"
              >
                <History className="w-3.5 h-3.5" />
                <span>Ver Registro Forense Completo</span>
              </button>}
            </div>
          </div>
        </div>
      )}
            </div>
          )}
        </div>
      </div>

      <nav aria-label="Navegación móvil" className="mobile-nav shrink-0 grid grid-cols-4 border-t border-line bg-surface text-xs lg:hidden">
        <button onClick={() => { setIsSidebarOpen(false); handleSelectTab('workspaces'); }}><TableIcon size={20} />Tablas</button>
        <button onClick={() => { setIsSidebarOpen(false); openDashboardTab(); }}><LayoutDashboard size={20} />Dashboards</button>
        <button onClick={() => window.dispatchEvent(new Event('fluxtable:search'))}><Search size={20} />Buscar</button>
        <button onClick={() => setIsSidebarOpen(value => !value)} aria-expanded={isSidebarOpen}><MoreHorizontal size={20} />Más</button>
      </nav>
      {/* Modal de Papelera */}
      {showTrashModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[80vh]">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-500" />
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">Papelera de Registros</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowTrashModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1 text-xs">
              {trashItems.length === 0 ? (
                <div className="text-center py-8 text-slate-400 font-mono">
                  No hay registros eliminados en la papelera.
                </div>
              ) : (
                trashItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg flex items-center justify-between bg-slate-50 dark:bg-slate-800/50"
                  >
                    <div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-white">
                        {item.id}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Eliminado: {new Date(item.deletedAt).toLocaleString('es-CL')}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestoreRow(item.id)}
                      className="flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md text-xs font-semibold shadow-sm transition-colors"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restaurar</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Modal de Suscripción iCal */}
      {showIcalModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl w-full max-w-md overflow-hidden flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Rss className="w-4 h-4 text-emerald-500" />
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">
                  Suscripción a Calendario iCal (.ics)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowIcalModal(false)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 dark:text-slate-400">
                Suscribe tu aplicación de calendario favorita (Apple Calendar en iPhone/Mac, Google Calendar o Outlook) para sincronizar automáticamente las fechas de arribo de los contenedores.
              </p>

              <div>
                <label className="block text-[11px] font-mono text-slate-400 mb-1">
                  URL de Suscripción Feed (HTTPS):
                </label>
                <div className="flex items-center gap-1.5 bg-slate-50 dark:bg-slate-800/80 p-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  <input
                    type="text"
                    readOnly
                    value={`${getBaseUrl()}/api/v1/calendar/ical?tableId=${currentTableId}`}
                    className="flex-1 bg-transparent font-mono text-[11px] outline-none text-slate-800 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(`${getBaseUrl()}/api/v1/calendar/ical?tableId=${currentTableId}`);
                      setCopiedIcal(true);
                      setTimeout(() => setCopiedIcal(false), 2000);
                    }}
                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded font-medium flex items-center gap-1 transition-colors"
                  >
                    {copiedIcal ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copiar</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="pt-2 flex flex-col gap-2">
                <a
                  href={`${getBaseUrl().replace(/^https?:\/\//, 'webcal://')}/api/v1/calendar/ical?tableId=${currentTableId}`}
                  className="w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg text-center flex items-center justify-center gap-1.5 shadow-sm transition-colors"
                >
                  <CalendarIcon className="w-3.5 h-3.5" />
                  <span>Abrir en Apple Calendar / iOS</span>
                </a>
                <p className="text-[10px] text-slate-400 text-center">
                  En iPhone o Mac esto abrirá Calendario directamente preguntando con qué frecuencia actualizar el feed.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Configuración de Base y Tabla */}
      <BaseSettingsModal
        initialData={metadata}
        isOpen={showBaseSettingsModal}
        onClose={() => setShowBaseSettingsModal(false)}
        onSave={handleSaveMetadata}
      />

      {/* Modal de Gestión de Miembros del Workspace (Issue #43) */}
      <WorkspaceMembersModal
        isOpen={showWorkspaceMembersModal}
        onClose={() => setShowWorkspaceMembersModal(false)}
        workspaceId={activeWorkspaceId || workspaces[0]?.id || ''}
        workspaceName={
          workspaces.find((w) => w.id === (activeWorkspaceId || workspaces[0]?.id))?.name ||
          'Mi Espacio'
        }
        currentUserEmail={user.email}
      />

      {/* Modal de Tokens de API de Base de Datos */}
      <ApiTokensModal
        isOpen={showApiTokensModal}
        onClose={() => setShowApiTokensModal(false)}
      />

      {/* Modal para Crear Nueva Tabla */}
      <NewTableModal
        isOpen={showNewTableModal}
        onClose={() => setShowNewTableModal(false)}
        onCreate={handleCreateTable}
      />

      {canEdit && showNewFieldModal && <NewFieldModal
        isOpen
        column={editingColumn}
        onClose={() => {
          setEditingColumn(undefined);
          setShowNewFieldModal(false);
        }}
        onCreate={handleCreateField}
        onConverted={(snapshotId) => {
          setConversion({ tableId: currentTableId, snapshotId });
          void loadData();
        }}
      />}
      {conversion?.tableId === currentTableId && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex gap-4 rounded-xl bg-slate-900 p-4 text-sm text-white shadow-lg">
          Columna convertida
          <button type="button" aria-label="Deshacer conversión" className="underline" onClick={async () => {
            try {
              const res = await fetch(`/api/database/snapshots/${conversion.snapshotId}/restore`, { method: 'POST' });
              if (!res.ok) throw new Error((await res.json()).error);
              await loadData();
            } catch (error) {
              alert(error instanceof Error ? error.message : 'No se pudo deshacer la conversión');
            } finally {
              setConversion(undefined);
            }
          }}>Deshacer</button>
          {canManage && <a className="underline" target="_blank" rel="noreferrer"
            href={`/api/database/snapshots/${conversion.snapshotId}`}>Ver copia</a>}
        </div>
      )}

      {/* Menu desplegable de Usuario y Workspaces (Print 1) */}
      <WorkspaceUserMenu
        isOpen={showWorkspaceUserMenu}
        onClose={() => setShowWorkspaceUserMenu(false)}
        workspaces={workspaces.map((w) => ({
          id: w.id,
          name: w.name,
          slug: w.slug,
          role: w.role,
          membersCount: w.membersCount,
          itemsCount: w.itemsCount,
        }))}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={(id) => {
          setActiveWorkspaceId(id);
          setViewMode('workspaces');
        }}
        onOpenNewWorkspace={handleCreateWorkspace}
        onOpenAdminTools={() => setShowAdminToolsModal(true)}
        onOpenMySettings={() => setShowMySettingsModal(true)}
        user={{
          name: user.name,
          email: user.email,
          role: user.role,
          isZeroTrust: user.isZeroTrust,
        }}
      />

      {/* Modal Admin Tools (Prints 2, 4, 5) */}
      <AdminToolsModal
        isOpen={showAdminToolsModal}
        onClose={() => setShowAdminToolsModal(false)}
      />

      {/* Modal My Settings (Print 8) */}
      <MySettingsModal
        isOpen={showMySettingsModal}
        onClose={() => setShowMySettingsModal(false)}
        user={{
          name: user.name,
          email: user.email,
          role: user.role,
        }}
        onUpdateUser={async (newName) => {
          setUser((prev) => ({ ...prev, name: newName }));
        }}
      />

      {/* Modal de Webhooks Salientes para n8n */}
      <TableWebhooksModal
        isOpen={showWebhooksModal}
        onClose={() => setShowWebhooksModal(false)}
        tableId={currentTableId}
        tableName={metadata.tableName || 'Lotes de Importación'}
      />

      {/* Modal de Snapshots y Rollback */}
      <TableSnapshotsModal
        isOpen={showSnapshotsModal}
        onClose={() => setShowSnapshotsModal(false)}
        tableId={currentTableId}
        tableName={metadata.tableName || 'Lotes de Importación'}
        onSnapshotRestored={() => {
          loadData();
        }}
      />

      {/* Drawer de Comentarios Polimórficos (Issue #28) */}
      <CommentsDrawer
        isOpen={showCommentsDrawer}
        onClose={() => setShowCommentsDrawer(false)}
        targetType={activeCommentTarget.type}
        targetId={activeCommentTarget.id}
        targetTitle={activeCommentTarget.title}
      />

      {/* Drawer de Auditoría y Trazabilidad de Agentes (Issue #29) */}
      <AuditLogDrawer
        isOpen={showAuditDrawer}
        onClose={() => setShowAuditDrawer(false)}
        tableId={currentTableId}
      />

      {/* Modal / Inspector de Receta de Construcción de KPIs (Issue #34) */}
      <KpiRecipeModal
        isOpen={!!inspectingKpiCode}
        kpiCode={inspectingKpiCode}
        onClose={() => setInspectingKpiCode(null)}
        onOpenTable={(tableId) => {
          openTableTab(tableId);
        }}
        onOpenDashboard={(dashboardId) => {
          openDashboardTab(dashboardId);
        }}
      />

      {/* Modal de Creación de Nueva Carpeta / Módulo de Negocio (Issue #35) */}
      <NewModuleModal
        isOpen={showNewModuleModal}
        onClose={() => setShowNewModuleModal(false)}
        workspaceId={newModuleWorkspaceId || activeWorkspaceId || workspaces[0]?.id || ''}
        workspaceName={workspaces.find((w) => w.id === (newModuleWorkspaceId || activeWorkspaceId))?.name || 'Negocios'}
        existingCategories={Array.from(new Set(workspaces.flatMap((w) => w.bases.map((b) => b.category)).filter(Boolean) as string[]))}
        onCreated={async (newModule) => {
          await loadWorkspaces();
          await loadTablesList();
          openCatalogTab(newModule, 'tables');
        }}
      />

      {/* Modal de Creación de Subcarpeta Anidada (Issue #36) */}
      <NewFolderModal
        isOpen={showNewFolderModal}
        onClose={() => setShowNewFolderModal(false)}
        workspaceId={activeWorkspaceId || workspaces[0]?.id || ''}
        baseId={folderModalContext.baseId}
        baseName={folderModalContext.baseName}
        parentFolderId={folderModalContext.parentFolderId}
        parentFolderName={folderModalContext.parentFolderName}
        onCreated={async () => {
          await loadWorkspaces();
        }}
      />
    </div>
  );
}
