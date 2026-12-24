'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  X, LayoutDashboard, Key, ShieldCheck, Users, Briefcase, Award, Search, RefreshCw,
} from 'lucide-react';

interface AdminToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Metrics {
  generatedAt: string;
  totals: { users: number; workspaces: number; modules: number; tables: number; records: number };
  newUsers: { last24h: number; last7d: number; last30d: number };
  activity: { date: string; edits: number }[];
  workspaces: {
    id: string; name: string; members: string[]; modules: number; records: number;
    storageBytes: number; createdAt: string;
  }[];
}

interface AdminUser {
  id: string; email: string; name: string; role: string; workspaces: string[];
  signedUp: string; isActive: boolean;
}

const ZONE = 'America/Santiago';
const number = new Intl.NumberFormat('es-CL');
const dateTime = new Intl.DateTimeFormat('es-CL', { timeZone: ZONE, dateStyle: 'short', timeStyle: 'short' });
// `date` ya viene como día de Chile: se formatea en UTC para que no retroceda un día.
const shortDay = new Intl.DateTimeFormat('es-CL', { timeZone: 'UTC', day: 'numeric', month: 'short' });
const formatDay = (date: string) => shortDay.format(new Date(`${date}T12:00:00Z`));

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${number.format(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value.toLocaleString('es-CL', { maximumFractionDigits: 1 })} ${units[unit]}`;
}

const ROLES: Record<string, string> = {
  superadmin: 'Administrador', member: 'Miembro', pending: 'Pendiente', shared: 'Lector de compartidos',
};

const TABS = [
  { id: 'dashboard', label: 'Resumen', Icon: LayoutDashboard },
  { id: 'users', label: 'Usuarios', Icon: Users },
  { id: 'workspaces', label: 'Espacios de trabajo', Icon: Briefcase },
  { id: 'auth', label: 'Autenticación', Icon: Key },
  { id: 'licenses', label: 'Licencias', Icon: Award },
] as const;

type Tab = (typeof TABS)[number]['id'];

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) {
    throw new Error(response.status === 403
      ? 'Se requiere rol de administrador.'
      : 'No se pudieron cargar los datos.');
  }
  return response.json();
}

const card = 'p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs';

const Figures = ({ title, rows }: { title: string; rows: [string, number][] }) => (
  <section className={`${card} space-y-2`} aria-label={title}>
    <div className="font-bold text-xs text-slate-900 dark:text-white">{title}</div>
    <dl className="space-y-1.5 text-xs">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between gap-3">
          <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
          <dd className="font-bold text-sm text-slate-900 dark:text-white">{number.format(value)}</dd>
        </div>
      ))}
    </dl>
  </section>
);

function ActivityChart({ activity }: { activity: Metrics['activity'] }) {
  if (activity.length === 0) {
    return <p className="py-8 text-center text-xs text-slate-600 dark:text-slate-400">Sin actividad en el período</p>;
  }
  const max = Math.max(...activity.map((a) => a.edits));
  const total = activity.reduce((acc, a) => acc + a.edits, 0);
  return (
    <>
      <p className="text-xs text-slate-600 dark:text-slate-400 mb-2">
        {number.format(total)} en total · máximo diario {number.format(max)}
      </p>
      <div className="h-32 flex items-end gap-0.5" role="img" aria-label={`Ediciones por día: ${number.format(total)} en 30 días`}>
        {activity.map((a) => (
          <div
            key={a.date}
            title={`${formatDay(a.date)}: ${number.format(a.edits)}`}
            className="flex-1 bg-blue-600 rounded-t"
            style={{ height: `${a.edits ? Math.max(4, (a.edits / max) * 100) : 0}%` }}
          />
        ))}
      </div>
      <div className="flex justify-between text-[10px] font-mono text-slate-600 dark:text-slate-400 mt-2">
        <span>{formatDay(activity[0].date)}</span>
        <span>{formatDay(activity[activity.length - 1].date)}</span>
      </div>
    </>
  );
}

const SearchBox = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs w-full sm:w-64">
    <Search className="w-3.5 h-3.5 text-slate-400" aria-hidden />
    <input
      type="search"
      aria-label={label}
      placeholder="Buscar"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-transparent outline-none w-full"
    />
  </div>
);

const DataTable = ({ label, headers, children }: { label: string; headers: string[]; children: React.ReactNode }) => (
  <div tabIndex={0} role="region" aria-label={label} className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-2xs">
    <table className="w-full text-left text-xs whitespace-nowrap">
      <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
        <tr>{headers.map((h) => <th key={h} scope="col" className="py-2.5 px-3">{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{children}</tbody>
    </table>
  </div>
);

const Chips = ({ values }: { values: string[] }) => (
  <div className="flex flex-wrap gap-1 max-w-xs">
    {values.length === 0 ? <span className="text-slate-600 dark:text-slate-400">Ninguno</span> : values.map((v) => (
      <span key={v} className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
        {v}
      </span>
    ))}
  </div>
);

export const AdminToolsModal: React.FC<AdminToolsModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  const [searchUser, setSearchUser] = useState('');
  const [searchWorkspace, setSearchWorkspace] = useState('');
  const [data, setData] = useState<{ metrics: Metrics; users: AdminUser[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [metrics, users] = await Promise.all([
        getJson<Metrics>('/api/admin/metrics'),
        getJson<AdminUser[]>('/api/admin/users'),
      ]);
      setData({ metrics, users });
    } catch (e) {
      // Sin datos antiguos a la vista: una cifra vieja no debe pasar por actual.
      setData(null);
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los datos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isOpen) void load(); }, [isOpen, load]);

  if (!isOpen) return null;

  const metrics = data?.metrics;
  const users = (data?.users ?? []).filter((u) =>
    `${u.name} ${u.email}`.toLowerCase().includes(searchUser.toLowerCase()));
  const workspaces = (metrics?.workspaces ?? []).filter((w) =>
    w.name.toLowerCase().includes(searchWorkspace.toLowerCase()));
  const needsData = activeTab === 'dashboard' || activeTab === 'users' || activeTab === 'workspaces';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="admin-settings-title"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl max-w-5xl w-full overflow-hidden flex flex-col h-[640px] max-h-full"
      >
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/50 dark:bg-slate-950/40 shrink-0">
          <h2 id="admin-settings-title" className="font-bold text-sm text-slate-900 dark:text-white">
            Ajustes de administración
          </h2>
          <button
            type="button"
            aria-label="Cerrar"
            onClick={onClose}
            className="p-1.5 min-w-11 min-h-11 flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" aria-hidden />
          </button>
        </div>

        <div className="flex flex-col sm:flex-row flex-1 overflow-hidden">
          <nav aria-label="Secciones" className="flex sm:flex-col gap-1 sm:w-52 border-b sm:border-b-0 sm:border-r border-slate-100 dark:border-slate-800 p-2 sm:p-3 text-xs bg-slate-50/40 dark:bg-slate-950/20 shrink-0 overflow-auto">
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                aria-current={activeTab === id ? 'page' : undefined}
                onClick={() => setActiveTab(id)}
                className={`shrink-0 flex items-center gap-2 px-2.5 py-1.5 min-h-11 sm:min-h-0 whitespace-nowrap rounded-lg text-left transition-colors ${
                  activeTab === id
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-900 dark:text-white font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                }`}
              >
                <Icon className="w-3.5 h-3.5 text-slate-500" aria-hidden />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="flex-1 min-w-0 p-4 sm:p-6 overflow-y-auto space-y-4">
            {needsData && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span role="status">
                  {loading ? 'Cargando…' : metrics ? `Actualizado: ${dateTime.format(new Date(metrics.generatedAt))}` : ''}
                </span>
                <button type="button" onClick={() => void load()} disabled={loading} className="flex items-center gap-1.5 px-2.5 py-1.5 min-h-11 sm:min-h-0 rounded-lg border border-slate-200 dark:border-slate-800 disabled:opacity-50">
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden /> Actualizar
                </button>
              </div>
            )}
            {needsData && error && (
              <p role="alert" className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800">{error}</p>
            )}

            {activeTab === 'dashboard' && (
              <>
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Resumen</h3>
                {metrics && (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <Figures title="Totales" rows={[
                        ['Usuarios', metrics.totals.users],
                        ['Espacios de trabajo', metrics.totals.workspaces],
                        ['Módulos', metrics.totals.modules],
                        ['Tablas', metrics.totals.tables],
                        ['Registros', metrics.totals.records],
                      ]} />
                      <Figures title="Usuarios nuevos" rows={[
                        ['Últimas 24 horas', metrics.newUsers.last24h],
                        ['Últimos 7 días', metrics.newUsers.last7d],
                        ['Últimos 30 días', metrics.newUsers.last30d],
                      ]} />
                    </div>
                    <section className={card} aria-label="Ediciones por día">
                      <div className="font-semibold text-xs text-slate-800 dark:text-white mb-2">
                        Ediciones por día (últimos 30 días)
                      </div>
                      <ActivityChart activity={metrics.activity} />
                    </section>
                  </>
                )}
              </>
            )}

            {activeTab === 'users' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white">Usuarios</h3>
                  <SearchBox label="Buscar usuarios" value={searchUser} onChange={setSearchUser} />
                </div>
                {data && (
                  <DataTable label="Lista de usuarios" headers={['Correo', 'Nombre', 'Rol', 'Espacios de trabajo', 'Alta', 'Activo']}>
                    {users.map((u) => (
                      <tr key={u.id}>
                        <td className="py-3 px-3 font-mono text-slate-900 dark:text-white">{u.email}</td>
                        <td className="py-3 px-3 font-medium text-slate-800 dark:text-slate-200">{u.name}</td>
                        <td className="py-3 px-3">{ROLES[u.role] ?? u.role}</td>
                        <td className="py-3 px-3"><Chips values={u.workspaces} /></td>
                        <td className="py-3 px-3 font-mono text-[11px]">{dateTime.format(new Date(u.signedUp))}</td>
                        <td className="py-3 px-3">{u.isActive ? 'Sí' : 'No'}</td>
                      </tr>
                    ))}
                  </DataTable>
                )}
              </>
            )}

            {activeTab === 'workspaces' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white">Espacios de trabajo</h3>
                  <SearchBox label="Buscar espacios de trabajo" value={searchWorkspace} onChange={setSearchWorkspace} />
                </div>
                {metrics && (workspaces.length === 0 ? (
                  <p className="text-xs text-slate-600 dark:text-slate-400">No hay espacios de trabajo.</p>
                ) : (
                  <DataTable label="Lista de espacios de trabajo" headers={['Nombre', 'Miembros', 'Módulos', 'Registros', 'Adjuntos', 'Creado']}>
                    {workspaces.map((w) => (
                      <tr key={w.id}>
                        <td className="py-3 px-3 font-bold text-slate-900 dark:text-white">{w.name}</td>
                        <td className="py-3 px-3"><Chips values={w.members} /></td>
                        <td className="py-3 px-3 font-bold">{number.format(w.modules)}</td>
                        <td className="py-3 px-3 font-mono">{number.format(w.records)}</td>
                        <td className="py-3 px-3 font-mono">{formatBytes(w.storageBytes)}</td>
                        <td className="py-3 px-3 font-mono text-[11px]">{dateTime.format(new Date(w.createdAt))}</td>
                      </tr>
                    ))}
                  </DataTable>
                ))}
              </>
            )}

            {activeTab === 'auth' && (
              <div className="space-y-3 max-w-lg">
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Autenticación</h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Métodos de acceso que admite FluxTable. Cuáles están activos depende de la configuración del servidor.
                </p>
                <ul className="list-disc pl-5 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                  <li>Correo y contraseña</li>
                  <li>Cuenta de Google (OAuth)</li>
                  <li>Cloudflare Access</li>
                </ul>
              </div>
            )}

            {activeTab === 'licenses' && (
              <div className="space-y-4 max-w-lg">
                <h3 className="text-xl font-bold text-slate-900 dark:text-white">Licencias</h3>
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/20 space-y-2">
                  <div className="flex items-center gap-2 text-blue-900 dark:text-blue-200 font-bold text-sm">
                    <ShieldCheck className="w-5 h-5 text-accent" aria-hidden />
                    <span>FluxTable · Edición Open-Source Soberana</span>
                  </div>
                  <p className="text-xs text-blue-800 dark:text-blue-300">
                    FluxTable incluye todas sus capacidades de base de datos y BI analítico sin planes de pago.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
