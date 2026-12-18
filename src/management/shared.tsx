import { useState, type ReactNode } from 'react';

export type Row = Record<string, any>;
export interface PageProps {
  staff?:Row[];
  patientId?: string;
  recordId?: string;
  page: string;
  role: string;
  department: string;
  rows: Row[];
  run: (action: string, data: Row) => Promise<boolean>;
  monitorPatients: Record<string, string>;
  openMonitor?: (id: string) => void;
}

function label(key: string) {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
}

interface FormProps {
  title: string;
  fields: Record<string, string | string[] | Record<string, string>>;
  initial?: Row;
  submit?: string;
  onSave: (data: Row) => Promise<boolean>;
}

export function Form({ title, fields, initial, submit, onSave }: FormProps) {
  const [pending, setPending] = useState(false);
  return <form className="mg-card" data-form={title} onChange={event => { event.currentTarget.dataset.dirty = 'yes'; }}
    onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      setPending(true);
      try {
        if (await onSave(data)) {
          delete form.dataset.dirty;
          if (!initial) form.reset();
        }
      } finally { setPending(false); }
    }}>
    <h3>{title}</h3>
    <fieldset disabled={pending} className="mg-fields">
      {Object.entries(fields).map(([field, type]) => {
        const name = field.replace(/^\?/, '');
        const required = field === name;
        const props = { name, required, defaultValue: initial?.[name] ?? '' };
        return <label key={name}>{label(name)}{required ? ' *' : ''}
          {typeof type !== 'string'
            ? <select {...props}><option value="">Select…</option>
              {Object.entries(type).map(([k, v]) => <option key={k} value={Array.isArray(type) ? v : k}>{v}</option>)}
            </select>
            : type === 'textarea' ? <textarea {...props} /> : <input {...props} type={type} />}
        </label>;
      })}
      <button className="mg-primary" type="submit">{pending ? 'Saving…' : submit ?? 'Save'}</button>
    </fieldset>
  </form>;
}

export function Table({rows, columns, actions}: {
  rows: Row[]; columns: string[]; actions?: (row: Row) => ReactNode;
}) {
  if (!rows.length) return <p className="mg-empty">No records to display.</p>;
  return <div className="mg-table"><table>
    <thead><tr>{columns.map(col => <th key={col}>{label(col)}</th>)}{actions && <th>Actions</th>}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={row.id ?? i} data-record={row.id} tabIndex={-1}>
      {columns.map(col => <td key={col}>{row[col] == null || row[col] === '' ? '—' :
        typeof row[col] === 'boolean' ? row[col] ? 'Yes' : 'No' : row[col]}</td>)}
      {actions && <td><div className="mg-actions">{actions(row)}</div></td>}
    </tr>)}</tbody>
  </table></div>;
}
