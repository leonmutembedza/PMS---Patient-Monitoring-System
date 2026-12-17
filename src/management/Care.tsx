import { useState } from 'react';
import { type PageProps, type Row, Form, Table } from './shared';

const patientFields = {
  name: 'text', dob: 'date', '?sex': ['Female', 'Male', 'Other', 'Unspecified'],
  '?phone': 'tel', '?email': 'email', '?address': 'text', '?emergencyContact': 'text',
  '?insurance': 'text', '?policy': 'text', '?coverageUntil': 'date', '?careTeam': 'text',
  '?duplicateReview': ['Separate patient'],
};

function Profile({rows, run, openMonitor, patient}: PageProps & {patient: Row}) {
  const [tab, setTab] = useState('Overview');
  const related = rows.filter(r => r.patientId === patient.id);
  const tabs: Record<string, string> = {
    Visits: 'encounter', Medications: 'prescription', Labs: 'lab', Documents: 'document', Billing: 'invoice',
  };
  return <section className="mg-card">
    <h2>{patient.name} · {patient.mrn}</h2>
    <div className="mg-actions">
      {['Overview', 'Timeline', ...Object.keys(tabs)].map(label =>
        <button key={label} aria-pressed={tab === label} onClick={() => setTab(label)}>{label}</button>)}
    </div>
    {tab === 'Overview' ? <>
      <dl className="mg-grid">{Object.entries(patient).filter(([key, value]) =>
        ['dob', 'phone', 'sex', 'emergencyContact', 'email', 'address', 'careTeam', 'insurance', 'policy', 'coverageUntil'].includes(key) && value
      ).map(([key, value]) => <div key={key}><dt>{key.replace(/[A-Z]/g, c => ' ' + c).toUpperCase()}</dt><dd>{value}</dd></div>)}</dl>
      {patient.status !== 'Archived' && patient.monitorId && openMonitor ?
        <button onClick={() => openMonitor(patient.monitorId)}>Open monitoring</button> : <p>No monitoring data available.</p>}
      {patient.status !== 'Archived' && <details>
        <summary>Edit registration</summary>
        <Form title="Edit registration" initial={patient} fields={patientFields}
          onSave={data => run('patients.edit', {...data, id: patient.id})} />
      </details>}
      <button onClick={() => run(patient.status === 'Archived' ? 'patients.restore' : 'patients.archive', {id:patient.id})}>
        {patient.status === 'Archived' ? 'Restore patient' : 'Archive patient'}
      </button>
    </> : <Table columns={['when', 'kind', 'detail', 'status']}
      rows={related.filter(r => tab === 'Timeline' || r.kind === tabs[tab]).map(r => ({
        ...r, when: r.created || r.arrived || r.start || r.date || '',
        detail: r.kind === 'invoice' ? '$' + (r.total / 100).toFixed(2) : r.name || r.reason || r.provider || r.text || r.event || '',
      })).sort((a,b) => b.when.localeCompare(a.when))} />}
  </section>;
}

function Registry(props: PageProps) {
  const { rows, run } = props;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const patients = rows.filter(r => r.kind === 'patient');
  const patient = patients.find(r => r.id === selected);
  const matches = patients.filter(r => [r.name, r.mrn, r.phone, r.email].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="mg-actions">
      <input type="search" aria-label="Search patients" value={query} placeholder="Name, MRN, phone or email"
        onChange={event => { setQuery(event.target.value); setSelected(''); }} />
      <span>{matches.length} records</span>
    </div>
    <details className="mg-card">
      <summary>Register patient</summary>
      <p>Search first to avoid duplicate records. Only choose Separate patient after reviewing possible matches.</p>
      <Form title="Registration" fields={patientFields} submit="Register" onSave={data => run('patients.register', data)} />
    </details>
    <Table rows={matches} columns={['mrn', 'name', 'dob', 'phone', 'status']}
      actions={r => <button onClick={() => setSelected(r.id)}>View chart</button>} />
    {patient && <Profile key={patient.id} patient={patient} {...props} />}
  </>;
}

export function Care(props: PageProps) {
  return <Registry {...props} />;
}
