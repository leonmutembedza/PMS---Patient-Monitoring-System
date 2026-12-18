import { useEffect, useState } from 'react';
import { type PageProps, type Row, Form, Table } from './shared';

const patientFields = {
  name: 'text', dob: 'date', '?sex': ['Female', 'Male', 'Other', 'Unspecified'],
  '?phone': 'tel', '?email': 'email', '?address': 'text', '?emergencyContact': 'text',
  '?insurance': 'text', '?policy': 'text', '?coverageUntil': 'date', '?careTeam': 'text',
  '?duplicateReview': ['Separate patient'],
};

function Profile({rows, run, openMonitor, patient, role, monitorPatients, staff=[]}: PageProps & {patient: Row}) {
  const assigned:string[]=patient.assignedStaff??[];
  const clinicians=staff.filter(u=>u.status==='ACTIVE' && !assigned.includes(u.user_id) &&
    u.roles.some((role:string)=>['NURSE','DOCTOR','CLINICIAN'].includes(role)));
  const [tab, setTab] = useState('Overview');
  const related = rows.filter(r => r.patientId === patient.id);
  const tabs: Record<string, string> = clinical(role) ? {
    Visits: 'encounter', Medications: 'prescription', Labs: 'lab', Documents: 'document',
  } : {};
  if (role === 'ADMIN') tabs.Billing = 'invoice';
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
      {clinical(role) && (patient.status !== 'Archived' && patient.monitorId && monitorPatients[patient.monitorId] && openMonitor ?
        <button onClick={() => openMonitor(patient.monitorId)}>Open monitoring</button> : <p>No monitoring data available.</p>)}
      {role==='ADMIN' && patient.status!=='Archived' && <details className="mg-card">
        <summary>Care assignments ({assigned.length})</summary>
        {assigned.map(id=><div key={id} className="mg-actions">
          {staff.find(u=>u.user_id===id)?.display_name??'Former department member'}
          <button onClick={()=>run('patients.assign',{patientId:patient.id,staffId:id,remove:true})}>Remove</button>
        </div>)}
        {clinicians.length ? <Form title="Assign care team member"
          fields={{staffId:Object.fromEntries(clinicians.map(u=>[u.user_id,u.display_name+' · '+u.username]))}}
          onSave={data=>run('patients.assign',{patientId:patient.id,...data})}/> :
          <p>No other active clinical staff in this department.</p>}
      </details>}
      {patient.status !== 'Archived' && <details>
        <summary>Edit registration</summary>
        <Form title="Edit registration" initial={patient} fields={patientFields}
          onSave={data => run('patients.edit', {...data, id: patient.id})} />
      </details>}
      {clinical(role) && <button onClick={() => run(patient.status === 'Archived' ? 'patients.restore' : 'patients.archive', {id:patient.id})}>
        {patient.status === 'Archived' ? 'Restore patient' : 'Archive patient'}
      </button>}
    </> : <Table columns={['when', 'kind', 'detail', 'status']}
      rows={related.filter(r => tab === 'Timeline' || r.kind === tabs[tab]).map(r => ({
        ...r, when: String(r.at || r.created || r.arrived || r.start || r.date || ''),
        detail: r.kind === 'invoice' ? '$' + (r.total / 100).toFixed(2) :
          r.kind === 'result' ? [r.name,r.value,r.units,r.stage].filter(Boolean).join(' · ') :
          r.name || r.reason || r.provider || r.text || r.event || '',
      })).sort((a,b) => b.when.localeCompare(a.when))} />}
  </section>;
}

function Registry(props: PageProps) {
  const { rows, run } = props;
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(props.patientId || '');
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
  if (props.page === 'appointments') return <Schedule {...props} />;
  if (props.page === 'queue') return <WaitingRoom {...props} />;
  if (props.page === 'encounters') return <Encounters {...props} />;
  if (props.page === 'beds') return <Beds {...props} />;
  return <Registry {...props} />;
}

function patientOptions(rows: Row[]) {
  return Object.fromEntries(rows.filter(r => r.kind === 'patient' && r.status !== 'Archived').map(r => [r.id, r.name + ' · ' + r.mrn]));
}

function clinical(role: string) {
  return ['ADMIN','DOCTOR','CLINICIAN','NURSE'].includes(role);
}

function localDay(d: Date) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function Schedule({rows, run,recordId}: PageProps) {
  const [day, setDay] = useState(()=>localDay(new Date(rows.find(r=>r.kind==='appointment'&&r.id===recordId)?.start??Date.now())));
  const [view, setView] = useState('Day');
  const [provider, setProvider] = useState('');
  const patients = patientOptions(rows);
  const hours = rows.filter(r => r.kind === 'availability');
  const providers = [...new Set<string>(hours.map(r => r.provider))];
  const start = new Date(day + 'T00:00');
  const end = new Date(start);
  if (view === 'Month') {
    start.setDate(1);
    end.setDate(1);
    end.setMonth(start.getMonth() + 1);
  } else end.setDate(start.getDate() + (view === 'Week' ? 7 : 1));
  const appointments = rows.filter(r => r.kind === 'appointment' && (!provider || provider === r.provider)
    && new Date(r.start) >= start && new Date(r.start) < end)
    .sort((a,b) => a.start.localeCompare(b.start))
    .map(r => ({ ...r, patient: patients[r.patientId] || 'Archived', localTime: new Date(r.start).toLocaleString() }));
  const timeFields = {provider: providers, start:'datetime-local'};
  const utc = (s:string) => new Date(s).toISOString();
  const local = (s:string) => new Date(s).toLocaleString();
  return <>
    <p>30-minute slots · Start on the hour or half-hour · {Intl.DateTimeFormat().resolvedOptions().timeZone}</p>
    <div className="mg-grid">
      <Form title="Provider availability" fields={{provider:'text',start:'datetime-local',end:'datetime-local'}}
        onSave={d => run('appointments.hours',{...d,start:utc(d.start),end:utc(d.end)})} />
      <Form title="Book a visit" fields={{patientId: patients, ...timeFields}} submit="Book"
        onSave={async d => {
          const saved = await run('appointments.book',{...d,start:utc(d.start)});
          if (saved) { setDay(d.start.slice(0,10)); setProvider(''); }
          return saved;
        }} />
    </div>
    <details className="mg-card">
      <summary>Available provider hours</summary>
      <Table rows={hours.map(r => ({...r,start:local(r.start),end:local(r.end)}))} columns={['provider','start','end']} />
    </details>
    <div className="mg-actions">
      <h2>Appointment agenda</h2>
      <input type="date" aria-label="Agenda start" value={day} onChange={e => setDay(e.target.value || localDay(new Date()))} />
      <select aria-label="Agenda range" value={view} onChange={e => setView(e.target.value)}>
        <option>Day</option><option>Week</option><option>Month</option>
      </select>
      <select aria-label="Provider" value={provider} onChange={e => setProvider(e.target.value)}>
        <option value="">All providers</option>{providers.map(p => <option key={p}>{p}</option>)}
      </select>
    </div>
    <Table rows={appointments} columns={['localTime','patient','provider','status']} actions={r =>
      ['Scheduled','Confirmed'].includes(r.status) && <>
        <button onClick={() => run('appointments.checkin',r)}>Check in</button>
        {r.status === 'Scheduled' ? <button onClick={() => run('appointments.confirm',r)}>Confirm</button>
          : <button onClick={() => run('appointments.noShow',r)}>No show</button>}
        <button onClick={() => run('appointments.cancel',r)}>Cancel</button>
        <details><summary>Reschedule</summary>
          <Form title="New slot" fields={timeFields}
            onSave={d => run('appointments.reschedule',{...d,start:utc(d.start),id:r.id,patientId:r.patientId})} />
        </details>
      </>} />
  </>;
}

function WaitingRoom({rows, run, role}: PageProps) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const patients = patientOptions(rows);
  const waiting = rows.filter(r => r.kind === 'queue' && ['Waiting','Called','Consultation'].includes(r.status))
    .sort((a,b) => Number(!!b.priority)-Number(!!a.priority) || a.number-b.number)
    .map((r):Row => ({...r, patient:patients[r.patientId], arrival: new Date(r.arrived).toLocaleTimeString(),
      wait: r.status === 'Consultation' ? '—' : Math.max(0,Math.floor((now-Date.parse(r.arrived))/60000)) + ' min'}));
  const next = waiting.find(r => r.status === 'Waiting');
  return <>
    <Form title="Walk-in check-in" fields={{patientId:patients}} submit="Join queue" onSave={d => run('queue.walkin',d)} />
    <div className="mg-actions"><h2>Waiting room</h2>
      {next && <button onClick={() => run('queue.call',next)}>Call next · #{next.number}</button>}
    </div>
    <Table rows={waiting} columns={['number','patient','location','priority','arrival','wait','status']}
      actions={r => r.status !== 'Consultation' && <>
        {r.status === 'Waiting' ? <button onClick={() => run('queue.call',r)}>Call</button> :
          <button onClick={() => run('queue.return',r)}>Return to queue</button>}
        <button onClick={() => run('queue.unavailable',r)}>Unavailable</button>
        <details><summary>Transfer</summary>
          <Form title="Within department" fields={{location:'text'}} onSave={d => run('queue.transfer',{...r,...d})}/>
        </details>
        {clinical(role) && r.status === 'Waiting' && !r.priority && <details><summary>Prioritize</summary>
          <Form title="Priority change" fields={{reason:'text'}} onSave={d => run('queue.priority',{...r,...d})}/>
        </details>}
      </>} />
  </>;
}

function AttachDocument({save}: {save:(data:Row) => Promise<boolean>}) {
  const [error,setError] = useState('');
  return <section>
    <Form title="Attach synthetic document · UTF-8 .txt up to 32 KiB"
      fields={{category:['Referral','Consent','Report','Other'],source:'text',file:'file'}}
      onSave={async ({category,source,file}) => {
        setError('');
        if (!file.name.toLowerCase().endsWith('.txt') || !file.size || file.size > 32768) {
          setError('Choose a nonempty .txt file up to 32 KiB.');
          return false;
        }
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          return await save({category,source,name:file.name,content:btoa(String.fromCharCode(...bytes))});
        } catch {
          setError('Could not read the file. Choose it again.');
          return false;
        }
      }} />
    {error && <p role="alert">{error}</p>}
  </section>;
}

function Encounters({rows, run,recordId}: PageProps) {
  const patients = patientOptions(rows);
  const [selected, setSelected] = useState(recordId??'');
  const list = rows.filter(r => r.kind === 'encounter').map((r):Row => ({
    ...r, patient: patients[r.patientId] || 'Archived', started: new Date(r.created).toLocaleString()
  })).reverse();
  const visit = list.find(r => r.id === selected);
  const entries = rows.filter(r => r.encounterId === selected);
  const active = visit && ['Open', 'Admitted'].includes(visit.status);
  const send = (action:string, data: Row) => run('encounters.' + action, {...data, encounterId:selected, patientId:visit?.patientId});
  return <>
    <Form title="Start consultation" fields={{patientId:patients, reason:'text'}}
      onSave={d => run('encounters.start',d)} submit="Start visit" />
    <Table rows={list} columns={['patient','reason','started','actor','status']}
      actions={r => <button onClick={() => setSelected(r.id)}>Review visit</button>} />
    {visit && <section key={selected} className="mg-card">
      <h2>{visit.patient} · {visit.reason}</h2>
      {visit.summary && <p>Summary · {visit.summary}</p>}
      <Table rows={entries.filter(r => r.kind === 'note')} columns={['created','category','actor','text','status','amends']}
        actions={r => r.status === 'Draft' ? <button onClick={() => send('sign',{id:r.id})}>Sign draft</button> :
          <details><summary>Amend</summary>
            <Form title="Signed addendum" fields={{text:'textarea'}} submit="Sign amendment"
              onSave={d => send('amend',{...d,id:r.id})} />
          </details>} />
      <div className="mg-grid">
        {active && <Form title="Clinical note" fields={{category:['Allergy','Diagnosis','Medical history','Surgical history',
          'Observation','Examination','Investigation','Care team','Handover','Follow-up','Other'],text:'textarea'}}
          onSave={d => send('note',d)} submit="Save draft" />}
        <AttachDocument save={d => send('document',d)} />
      </div>
      <Table rows={entries.filter(r => r.kind === 'document')} columns={['created','actor','name','category','source']}
        actions={r => r.content && <details><summary>Read text</summary>
          <pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{r.content}</pre>
        </details>} />
      {visit.status === 'Open' && <Form title="Close outpatient visit" fields={{summary:'textarea'}}
        onSave={d => send('complete',d)} submit="Complete consultation" />}
    </section>}
  </>;
}

function Beds({rows, run, role, monitorPatients, openMonitor}: PageProps) {
  const patients = patientOptions(rows);
  const beds = rows.filter(r => r.kind === 'bed');
  const available = Object.fromEntries(beds.filter(r => r.status === 'Available').map(b => [b.id, b.ward + ' · ' + b.name]));
  const visits = rows.filter(r => r.kind === 'encounter' && ['Open', 'Admitted'].includes(r.status));
  return <>
    <details className="mg-card">
      <summary>Add a bed</summary>
      <Form title="New bed" fields={{ward:'text',name:'text'}} onSave={d => run('beds.add',d)} />
    </details>
    <div className="mg-grid">
      {beds.map(b => <section key={b.id} data-record={b.id} tabIndex={-1} className="mg-card">
        <h3>{b.ward} · {b.name}</h3>
        <p>{b.status} {patients[b.patientId]}</p>
        {b.status !== 'Occupied' && <details>
          <summary>Change status</summary>
          <Form title="Bed availability" fields={{status:['Available','Reserved','Cleaning','Out of service']}}
            onSave={d => run('beds.state',{...d,bedId:b.id})} />
        </details>}
      </section>)}
    </div>
    {clinical(role) && <>
      <h2>Admissions and transfers</h2>
      {!visits.length && <p>Start a consultation in Encounters to admit a patient.</p>}
      {visits.map(v => {
        const monitor = rows.find(r => r.kind === 'patient' && r.id === v.patientId)?.monitorId;
        const admitted = v.status === 'Admitted';
        const send = (action: string, data: Row) => run('beds.' + action, {...data,encounterId:v.id});
        return <section className="mg-card" key={v.id}>
          <h3>{patients[v.patientId]} · {admitted ? beds.find(b => b.id === v.bedId)?.name : v.reason}</h3>
          <div className="mg-grid">
            {Object.keys(available).length ? <Form title="Available beds" fields={{bedId:available}} submit={admitted ? 'Transfer' : 'Admit'}
              onSave={d => send(admitted ? 'transfer' : 'admit',d)} /> : <p>No available beds.</p>}
            {admitted && <>
              <Form title="Discharge summary" fields={{summary:'textarea'}} onSave={d => send('discharge',d)} submit="Discharge" />
              {monitor && openMonitor && monitorPatients[monitor] ? <div className="mg-actions">
                <button onClick={() => openMonitor(monitor)}>Open monitoring · {monitorPatients[monitor]}</button>
                <button onClick={() => send('unlink',{})}>Unlink</button>
              </div> : <div>
                <p>No monitoring data available.</p>
                {Object.keys(monitorPatients).length > 0 && <Form title="Link synthetic monitoring" fields={{monitorId:monitorPatients}}
                  onSave={d => send('link',d)} submit="Link simulation" />}
              </div>}
            </>}
          </div>
        </section>;
      })}
    </>}
  </>;
}
