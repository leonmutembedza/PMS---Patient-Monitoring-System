import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Cable, Trash2 } from 'lucide-react';

interface Profile {
  id: string;
  device: string;
  department: string;
  protocol: string;
  host: string;
  port: number;
  tls: boolean;
}

const field = 'mt-1 block w-full rounded-md border border-input bg-background px-3 py-2';

export function Connectivity({ departments }: { departments: { id: string; name: string }[] }) {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [protocol, setProtocol] = useState('HL7 v2 / MLLP');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [removing, setRemoving] = useState('');

  useEffect(() => {
    let active = true;
    invoke<Profile[]>('list_device_profiles')
      .then(items => { if (active) setProfiles(items); })
      .catch(reason => { if (active) setError(String(reason)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, []);

  async function change(command: string, args: Record<string, unknown>, success: string) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      setProfiles(await invoke<Profile[]>(command, args));
      setMessage(success);
      setRemoving('');
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    } finally { setBusy(false); }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const profile = {
      device: data.get('device'), department: data.get('department'), protocol,
      host: data.get('host'), port: Number(data.get('port')), tls: protocol === 'FHIR REST' || data.has('tls'),
    };
    if (await change('add_device_profile', { profile }, 'Profile saved locally. No connection was opened.')) {
      form.reset();
      setProtocol('HL7 v2 / MLLP');
    }
  }

  return <section className="space-y-5 text-sm">
    <div className="rounded-xl border border-border bg-card p-5">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Cable size={20}/> Medical device connectivity</h2>
      <p className="mt-2 text-muted-foreground">Demo configuration only. PMS stores local profiles and continues to display synthetic signals. It cannot connect to devices or receive readings.</p>
      <ol className="mt-3 list-decimal space-y-1 pl-5">
        <li>Ask hospital IT and biomedical engineering for a test gateway, protocol, port and TLS requirements.</li>
        <li>Choose the department and enter a fictional equipment label. Use a test hostname or IP address. Leave out credentials and patient details.</li>
        <li>Save the profile for review. Live use requires a separate device adapter and validation of identity mapping, certificates, timestamps and units.</li>
      </ol>
    </div>
    <form onSubmit={save} className="rounded-xl border border-border bg-card p-5">
      <h3 className="mb-4 font-semibold">New gateway profile</h3>
      <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label>Department<select name="department" className={field} required defaultValue="">
          <option value="">Select department</option>
          {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select></label>
        <label>Device label<input className={field} required name="device" maxLength={80} placeholder="Demo monitor 01"/></label>
        <label>Protocol<select className={field} value={protocol} onChange={e => setProtocol(e.target.value)}>
          <option>HL7 v2 / MLLP</option><option>FHIR REST</option>
        </select></label>
        <label>Gateway hostname or IP<input name="host" required maxLength={253} className={field} placeholder="gateway.example" autoComplete="off"/></label>
        <label>Port<input type="number" required name="port" min={1} max={65535} className={field}/></label>
        <label className="flex items-center gap-2 self-center">
          <input key={protocol} type="checkbox" name="tls" defaultChecked disabled={protocol==='FHIR REST'}/>
          TLS encryption {protocol==='FHIR REST' && '(required)'}
        </label>
        <button disabled={!departments.length} className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground disabled:opacity-50">Save profile</button>
      </fieldset>
    </form>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <p role="status">{busy ? 'Updating profiles…' : message}</p>
    <h3 className="font-semibold">Saved profiles · {profiles.length}</h3>
    {!busy && !profiles.length && !error && <p className="text-muted-foreground">No device profiles saved yet.</p>}
    {profiles.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
      <div className="min-w-0 break-words">
        <strong>{p.device}</strong> · {departments.find(d => d.id===p.department)?.name ?? p.department+' (inactive)'}
        <p className="mt-1 text-muted-foreground">{p.protocol} · {p.host} · Port {p.port} · TLS {p.tls ? 'on' : 'off'} · Offline</p>
      </div>
      {removing===p.id ? <div className="flex items-center gap-3">
        <button type="button" disabled={busy} onClick={()=>setRemoving('')}>Cancel</button>
        <button type="button" disabled={busy} className="text-destructive" onClick={()=>change('delete_device_profile',{id:p.id},'Profile deleted.')}>Confirm deletion</button>
      </div> : <button type="button" aria-label={'Delete profile '+p.device} className="rounded-md p-2 text-destructive hover:bg-accent"
        disabled={busy} onClick={()=>setRemoving(p.id)}><Trash2 size={17}/></button>}
    </div>)}
  </section>;
}
