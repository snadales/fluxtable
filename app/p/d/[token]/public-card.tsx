'use client';

import React, { useEffect, useRef, useState } from 'react';

type Result = { columns: string[]; rows: (number | string | boolean | null)[][]; truncated: boolean };
type Props = { name: string; chartType: string; endpoint: string };

function display(value: Result['rows'][number][number]) {
  if (typeof value === 'boolean') return value ? 'Sí' : 'No';
  return value == null ? '—' : String(value);
}

function Chart({ data, type }: { data: Result; type: string }) {
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = container.current;
    if (!el) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    import('./charts').then(({ init }) => {
      if (disposed) return;
      const chart = init(el);
      const observer = new ResizeObserver(() => chart.resize());
      cleanup = () => { observer.disconnect(); chart.dispose(); };
      const category = { type: 'category' as const, data: data.rows.map(row => display(row[0])) };
      const value = { type: 'value' as const };
      const horizontal = type === 'horizontal_bar';
      chart.setOption({
        grid: { left: 10, right: 16, top: 16, bottom: 10, containLabel: true },
        tooltip: { trigger: 'axis', renderMode: 'richText' },
        xAxis: horizontal ? value : category,
        yAxis: horizontal ? category : value,
        series: [{ name: data.columns[1], type: type === 'line' ? 'line' : 'bar',
          color: '#1D5BD8', data: data.rows.map(row => row[1] == null ? null : Number(row[1])) }],
      });
      observer.observe(el);
    }).catch(() => { if (!disposed) el.textContent = 'Gráfico no disponible. Consulta los datos de la tabla.'; });
    return () => { disposed = true; cleanup?.(); };
  }, [data, type]);
  return <div className="h-64" aria-hidden="true" ref={container} />;
}

function Content({ name, chartType, data }: Omit<Props, 'endpoint'> & { data: Result }) {
  if (!data.rows.length) return <p>Sin resultados.</p>;
  if (chartType === 'kpi' && data.columns.length === 1 && data.rows.length === 1) {
    return <p className="text-3xl font-bold tabular-nums text-accent">{display(data.rows[0][0])}</p>;
  }
  const table = <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-label={name}>
    <table className="w-full text-left tabular-nums">
      <caption className="sr-only">{name}</caption>
      <thead className="sticky top-0 bg-surface-sunken"><tr>{data.columns.map((col, i) =>
        <th className="min-w-28 p-2" key={i} scope="col">{col}</th>)}</tr></thead>
      <tbody>{data.rows.map((row, i) => <tr key={i} className="border-t border-line">
        {row.map((value, j) => <td key={j} className="p-2">{display(value)}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
  if (!['bar', 'line', 'horizontal_bar'].includes(chartType) || data.columns.length < 2) return table;
  return <>
    <Chart data={data} type={chartType} />
    <details><summary className="cursor-pointer py-3 font-semibold text-accent">Ver datos</summary>{table}</details>
  </>;
}

export function PublicCard({ name, chartType, endpoint }: Props) {
  const [data, setData] = useState<Result>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { signal: controller.signal, cache: 'no-store', credentials: 'omit' }).then(async res => {
      if (res.status === 429) return setError('Demasiadas solicitudes. Inténtalo en un minuto.');
      if (!res.ok) throw new Error();
      setData(await res.json());
    }).catch(() => {
      if (!controller.signal.aborted) setError('Tarjeta no disponible. Actualiza la página para comprobar el enlace.');
    });
    return () => controller.abort();
  }, [endpoint]);
  return <article className="min-w-0 space-y-3 rounded-xl border border-line bg-surface p-5 shadow-sm">
    <h2 className="h3">{name}</h2>
    {data ? <Content name={name} chartType={chartType} data={data} /> : <p role="status">{error || 'Cargando datos…'}</p>}
    {data?.truncated && <p className="footnote">Se muestran las primeras 500 filas.</p>}
  </article>;
}
