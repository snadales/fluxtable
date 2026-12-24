import { Bot, CircleHelp, Plug, User } from 'lucide-react';
import { actorLabel, type ActorLabel } from '@/lib/actor-label';
import type { RowData } from './data-grid';

const icons = { Persona: User, Integración: Plug, Agente: Bot };

function Author({ title, author }: { title: string; author: ActorLabel }) {
  const Icon = author.type ? icons[author.type] : CircleHelp;
  const date = author.at ? new Date(author.at) : null;
  const full = date?.toLocaleString('es-CL', { dateStyle: 'full', timeStyle: 'long' });
  return (
    <div role="group" aria-label={title} className="rounded-lg border border-line p-2 space-y-0.5">
      <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase text-ink-3">
        <span>{title}</span>
        {date && <time dateTime={author.at} title={full}>
          <span aria-hidden="true">{date.toLocaleString('es-CL', { dateStyle: 'short', timeStyle: 'short' })}</span>
          <span className="sr-only">{full}</span>
        </time>}
      </div>
      <div className="flex items-center gap-1.5 font-semibold text-ink [overflow-wrap:anywhere]">
        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{author.name}{author.type && <span className="font-normal text-ink-3"> · {author.type}</span>}</span>
      </div>
    </div>
  );
}

export function RecordAuthors({ record }: { record: RowData }) {
  return <>
    <Author title="Creado por" author={actorLabel(record.actorLineage?.createdBy, record.createdBy, record.createdAt)} />
    <Author title="Modificado por" author={actorLabel(record.actorLineage?.updatedBy, record.updatedBy, record.updatedAt)} />
  </>;
}
