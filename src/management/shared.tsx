import { useState, useRef, type ReactNode } from 'react';

import { Bed, Check, ChevronDown, Hospital, Pill, Search, Stethoscope, UserRound, X } from 'lucide-react';

export type Row = Record<string, any>;
export interface PageProps {
  staff?:Row[];
  pilot?:boolean;
  calendarStart?:string;
  focus?:string;
  gatewayConfigured?:boolean;
  onView?: (view:string)=>void;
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
  if (key==='dob') return 'Date of birth';
  if (key==='mrn') return 'MRN';
  if (key==='id') return 'Record';
  return key.replace(/Id$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());
}

export function Picker({title,options,value,onPick,disabled,placeholder}:{
  title:string; options:Record<string,string>; value:string;
  onPick:(key:string)=>void; disabled?:boolean; placeholder?:string;
}) {
  const Icon=({Patient:UserRound,Provider:Stethoscope,'Filter by provider':Stethoscope,
    Department:Hospital,Bed,Batch:Pill} as Record<string,typeof Search>)[title];
  const dialog=useRef<HTMLDialogElement>(null);
  const [query,search]=useState('');
  const items=Object.entries(options);
  const matches=items.filter(([,text])=>text.toLowerCase().includes(query.trim().toLowerCase()));
  function choose(key:string) {
    dialog.current?.close();
    onPick(key);
  }
  return <span className="mg-picker">
    <button type="button" disabled={disabled||!items.length} aria-haspopup="dialog"
      aria-label={title} title={options[value]||title} onClick={()=>{
        search('');
        dialog.current?.showModal();
        dialog.current?.querySelector('input')?.focus();
      }}>
      {Icon&&<Icon size={16}/>}
      <span>{options[value]??(items.length?placeholder??'Choose '+title.toLowerCase():'None available')}</span>
      {title==='Patient'?<Search size={16}/>:<ChevronDown size={15}/>}
    </button>
    <dialog ref={dialog} aria-label={title}>
      <span className="mg-list-heading"><strong>{title}</strong>
        <button type="button" aria-label="Close picker" onClick={()=>dialog.current?.close()}><X size={16}/></button>
      </span>
      <span className="mg-filter"><Search size={16}/><input type="search" aria-label={'Search '+title}
        placeholder={title==='Patient'?'Name or MRN':'Search…'} value={query} onChange={e=>{e.stopPropagation();search(e.target.value);}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(matches.length===1) choose(matches[0][0]);}}}/></span>
      <span className="mg-options">
        {matches.map(([id,text])=><button type="button" key={id} value={id} aria-pressed={id===value} onClick={()=>choose(id)}>
          {text}{id===value&&<Check size={16}/>}
        </button>)}
        {!matches.length && 'No matches'}
      </span>
    </dialog>
  </span>;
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
  const [picked,pick]=useState<Row>({});
  const formRef=useRef<HTMLFormElement>(null);
  const missing=Object.entries(fields).some(([field,type])=>!field.startsWith('?')&&typeof type!=='string'&&
    !Array.isArray(type)&&!type[picked[field]??initial?.[field]??'']);
  return <form ref={formRef} className="mg-card" data-form={title} onChange={event => { event.currentTarget.dataset.dirty = 'yes'; }}
    onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = Object.fromEntries(new FormData(form));
      setPending(true);
      try {
        if (await onSave(data)) {
          delete form.dataset.dirty;
          if (!initial) {form.reset();pick({});}
        }
      } finally { setPending(false); }
    }}>
    <h3>{title}</h3>
    <fieldset disabled={pending} className="mg-fields">
      {Object.entries(fields).map(([field, type]) => {
        const name = field.replace(/^\?/, '');
        const required = field === name;
        const props = { name, required, defaultValue: initial?.[name] ?? '' };
        const title=label(name);
        const caption=title+(required?' *':'');
        if (typeof type==='string') return <label key={name}>{caption}
          {type==='textarea'?<textarea {...props}/>:<input {...props} type={type}/>}
        </label>;
        if (Array.isArray(type)) return <fieldset key={name} className="mg-choices">
          <legend>{caption}</legend>
          {(required?type:['',...type]).map(option=><label key={option}>
            <input type="radio" name={name} required={required} value={option} defaultChecked={props.defaultValue===option}/>
            <span>{option||'None'}</span>
          </label>)}
        </fieldset>;
        const value=picked[name]??props.defaultValue;
        return <div key={name} className="mg-field">{caption}
          <Picker title={title} options={required?type:{'':'None',...type}} value={value}
            onPick={id=>{
              if(formRef.current) formRef.current.dataset.dirty='yes';
              pick({...picked,[name]:id});
            }}/>
          <input type="hidden" name={name} value={value}/>
        </div>;
      })}
      <button className="mg-primary" disabled={missing} type="submit">{pending ? 'Saving…' : submit ?? 'Save'}</button>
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
        col==='status'?<span className="mg-status" data-status={row[col]}>{row[col]}</span>:
        typeof row[col] === 'boolean' ? row[col] ? 'Yes' : 'No' : row[col]}</td>)}
      {actions && <td><div className="mg-actions">{actions(row)}</div></td>}
    </tr>)}</tbody>
  </table></div>;
}
