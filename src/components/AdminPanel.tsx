import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, Plus, Search, Users, X, Trash2 } from 'lucide-react';
import { useDirectory } from './DepartmentDirectory';
import { Connectivity } from './Connectivity';
import { Building2, Cable, ShieldCheck } from 'lucide-react';
import type { AuditEvent, DepartmentId, UserSummary } from '../types';

export const staffRoles: Record<string, string> = {
  NURSE: 'Nurse', DOCTOR: 'Doctor', CLINICIAN: 'Clinician', COORDINATOR: 'Unit coordinator',
  RECEPTIONIST: 'Receptionist', PHARMACIST: 'Pharmacist', LAB_TECH: 'Laboratory technician',
  ACCOUNTANT: 'Accountant', ADMIN: 'Administrator',
};

const roleOptions = Object.entries(staffRoles).map(([role, name]) => <option key={role} value={role}>{name}</option>);

interface AdminPanelProps { currentUserId: string; onClose: () => void; appearance: React.ReactNode; }

export function AdminPanel({ currentUserId, onClose, appearance }: AdminPanelProps) {
  const {departments:DEPARTMENTS,update}=useDirectory();
  const [tab,setTab]=useState('Governance');
  const [removing,setRemoving]=useState('');
  const tabs=[['Governance',ShieldCheck],['Department Management',Building2],['Connectivity',Cable]] as const;
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [username, setUsername] = useState('');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [accountToDelete, setAccountToDelete] = useState<UserSummary | null>(null);
  const [departmentUser, setDepartmentUser] = useState<UserSummary | null>(null);
  const [departmentDraft, setDepartmentDraft] = useState<DepartmentId[]>([]);
  const [newDepartments, setNewDepartments] = useState<DepartmentId[]>([DEPARTMENTS[0].id]);
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('NURSE');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    try { setUsers(await invoke<UserSummary[]>('list_users')); }
    catch (reason) { setError(String(reason)); }
  };
  useEffect(() => { void refresh(); }, []);
  const refreshAudit = async () => { try { setAuditEvents(await invoke<AuditEvent[]>('list_audit_events', { limit: 100 })); } catch (reason) { setError(String(reason)); } };

  const create = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      await invoke('create_user', {
        username,
        password,
        role,
        departments: role === 'ADMIN' ? DEPARTMENTS.map(item => item.id) : newDepartments,
      });
      setUsername(''); setPassword(''); setAdding(false);
      setRole('NURSE'); setNewDepartments([DEPARTMENTS[0].id]);
      await refresh();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };

  async function changeDirectory(id:string,name?:string) {
    setBusy(true);setError(null);
    try {
      const list=await invoke<{id:string;name:string}[]>(name===undefined?'delete_department':'add_department',{id,name});
      update(list);
      setRemoving('');
      setNewDepartments([list[0].id]);
      await refresh();
      return true;
    } catch (reason) { setError(String(reason));return false; }
    finally {setBusy(false);}
  }

  const changeRole = async (userId: string, nextRole: string) => {
    setError(null);
    try {
      await invoke('set_user_role', { userId, role: nextRole });
      await refresh();
    } catch (reason) { setError(String(reason)); }
  };

  const toggleAccess = async (user: UserSummary) => {
    setBusy(true);
    setError(null);
    try {
      await invoke('set_user_active', { userId: user.user_id, active: user.status !== 'ACTIVE' });
      await refresh();
      if (showAudit) await refreshAudit();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };

  const openDepartments = (user: UserSummary) => {
    setDepartmentUser(user);
    setDepartmentDraft(user.departments);
    setError(null);
  };

  const saveDepartments = async () => {
    if (!departmentUser || departmentDraft.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await invoke('set_user_departments', {
        userId: departmentUser.user_id,
        departments: departmentDraft,
      });
      setDepartmentUser(null);
      await refresh();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };

  const deleteAccount = async () => {
    if (!accountToDelete) return;
    setBusy(true);
    setError(null);
    try {
      await invoke('delete_user', { userId: accountToDelete.user_id });
      setAccountToDelete(null);
      await refresh();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };


  const filteredUsers = users.filter(user => `${user.username} ${user.display_name} ${user.roles.join(' ')} ${user.status}`.toLowerCase().includes(query.toLowerCase()));

  return <div className="fixed inset-0 z-[1300] overflow-y-auto bg-background text-foreground">
    <header className="flex h-16 items-center justify-between border-b border-border bg-card px-5">
      <button onClick={onClose} className="flex items-center gap-3 text-sm font-medium"><ArrowLeft className="h-4 w-4"/>Back to PMS</button>
      {appearance}
    </header>
    <main className="mx-auto max-w-6xl px-5 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold">Settings</h1>
      <nav className="my-6 flex flex-wrap gap-2 border-b border-border" aria-label="Settings">
        {tabs.map(([title,Icon])=><button key={title} disabled={busy} aria-current={tab===title?'page':undefined}
          className="flex items-center gap-2 border-b-2 border-transparent px-3 py-3 text-sm font-medium text-muted-foreground hover:text-foreground aria-current:border-primary aria-current:text-primary"
          onClick={()=>{setTab(title);setError(null);setRemoving('');}}>
          <Icon size={17}/>{title}
        </button>)}
      </nav>
      {tab==='Connectivity' ? <Connectivity departments={DEPARTMENTS}/> : tab==='Department Management' ? <section>
        <h2 className="text-xl font-semibold">Hospital departments</h2>
        <p className="mt-1 text-sm text-muted-foreground">Departments appear in both workspaces. Assign staff access under Governance.</p>
        <form className="my-6 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-5" onSubmit={async event=>{
          event.preventDefault();
          const form=event.currentTarget;
          const data=new FormData(form);
          if(await changeDirectory(String(data.get('id')),String(data.get('name')))) form.reset();
        }}>
          <label className="text-sm">Code<input required name="id" pattern="[A-Za-z][A-Za-z0-9_\-]{0,15}" maxLength={16} placeholder="ORTHO" className="mt-2 block h-10 w-40 rounded-md border border-input bg-background px-3 uppercase"/></label>
          <label className="flex-1 text-sm">Department name<input required name="name" maxLength={80} placeholder="Orthopedics" className="mt-2 block h-10 w-full rounded-md border border-input bg-background px-3"/></label>
          <button disabled={busy} className="flex h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm text-primary-foreground"><Plus size={16}/>Add department</button>
        </form>
        {error && <p role="alert" className="mb-4 text-sm text-critical">{error}</p>}
        <div className="divide-y divide-border rounded-xl border border-border bg-card">
          {DEPARTMENTS.map(d=><div key={d.id} className="flex flex-wrap items-center gap-4 p-4 text-sm">
            <span className="min-w-20 font-mono text-muted-foreground">{d.id}</span>
            <strong className="flex-1 break-words">{d.name}</strong>
            {removing===d.id ? <>
              <p className="max-w-sm text-muted-foreground">Archive this department? Its records are retained. Add the same code and name to restore access.</p>
              <button disabled={busy} onClick={()=>setRemoving('')}>Cancel</button>
              <button disabled={busy} className="rounded-md bg-critical px-3 py-2 text-critical-foreground" onClick={()=>changeDirectory(d.id)}>Confirm deletion</button>
            </> : <button disabled={busy || DEPARTMENTS.length===1} className="flex items-center gap-2 text-critical disabled:opacity-40"
              aria-label={'Delete '+d.name} onClick={()=>{setError(null);setRemoving(d.id);}}><Trash2 size={15}/>Delete</button>}
          </div>)}
        </div>
      </section> : <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
        <div><h2 className="text-xl font-semibold">Staff accounts</h2><p className="mt-2 text-sm text-muted-foreground">{users.length} accounts · Roles and access</p></div>
        <button onClick={() => { setAdding(true); setError(null); }} className="flex items-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground"><Plus className="h-4 w-4"/>Add staff</button>
      </div>
      <div className="mt-8 border-y border-border py-4">
        <label className="relative block max-w-sm"><Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground"/><input aria-label="Search staff" placeholder="Search staff name or username…" value={query} onChange={event => setQuery(event.target.value)} className="h-10 w-full rounded-md border border-input bg-card pl-10 pr-3 text-sm"/></label>
      </div>
      {error && <p role="alert" className="mt-4 border border-critical/20 bg-critical-soft p-3 text-sm text-critical">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="border-b border-border bg-surface-subtle text-xs text-muted-foreground"><tr><th className="px-4 py-3 font-medium">Staff member</th><th className="px-4 py-3 font-medium">Staff role</th><th className="px-4 py-3 font-medium">Departments</th><th className="px-4 py-3 font-medium">Status</th><th className="w-16 px-4 py-3"/></tr></thead>
          <tbody>{filteredUsers.map(user => {
            return <tr key={user.user_id} className="border-b border-border">
              <td className="px-4 py-5"><p className="font-medium">{user.display_name}</p><p className="mt-1 text-xs text-muted-foreground">{user.username}</p></td>
              <td className="px-4"><select aria-label={`Change ${user.username} staff role`} disabled={user.user_id === currentUserId} value={user.roles[0]} onChange={event => void changeRole(user.user_id, event.target.value)} className="rounded-md border border-input bg-card px-2 py-1.5 text-sm">{roleOptions}</select></td>
              <td className="px-4"><div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{user.roles.includes('ADMIN') ? 'All departments' : `${user.departments.length} selected`}</span><button type="button" disabled={user.roles.includes('ADMIN')} onClick={() => openDepartments(user)} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50">Edit</button></div></td>
              <td className="whitespace-nowrap px-4">
                <span className={user.status === 'ACTIVE' ? 'text-success' : 'text-warning'}>{user.status === 'ACTIVE' ? 'Active' : 'Suspended'}</span>
                {user.user_id === currentUserId ? <span className="ml-2 text-xs text-muted-foreground">Current session</span> :
                  <button type="button" disabled={busy} onClick={() => void toggleAccess(user)}
                    aria-label={`${user.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'} ${user.username}`}
                    className="ml-2 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent disabled:opacity-50">
                    {user.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
                  </button>}
              </td>
              <td className="px-4"><button type="button" disabled={user.user_id === currentUserId} title={user.user_id === currentUserId ? 'You cannot delete your own account' : 'Delete staff account'} aria-label={`Delete ${user.username}`} onClick={() => setAccountToDelete(user)} className="rounded-md p-2 text-muted-foreground hover:bg-critical-soft hover:text-critical disabled:cursor-not-allowed disabled:opacity-30"><Trash2 className="h-4 w-4"/></button></td>
            </tr>;
          })}</tbody>
        </table>
        {!filteredUsers.length && <div className="py-16 text-center text-muted-foreground"><Users className="mx-auto mb-3 h-6 w-6"/>{query ? 'No staff accounts match your search.' : 'No staff accounts yet.'}</div>}
      </div>
      <button onClick={() => { setShowAudit(value => !value); if (!showAudit) void refreshAudit(); }} className="mt-6 text-sm text-primary underline">{showAudit ? 'Hide audit log' : 'View audit log'}</button>
      {showAudit && <div className="mt-3 max-h-56 overflow-auto rounded-md border border-border text-xs">{auditEvents.map(event => <div key={event.id} className="grid grid-cols-[10rem_1fr_1fr] gap-3 border-b border-border px-3 py-2"><span className="text-muted-foreground">{event.created_at}</span><span className="font-mono">{event.action}</span><span>{event.resource_type ?? 'system'}{event.resource_id ? ` / ${event.resource_id}` : ''}</span></div>)}</div>}
      </>}
    </main>
    {adding && <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-overlay p-4" onClick={() => !busy && setAdding(false)}>
      <section role="dialog" aria-modal="true" aria-label="Add staff" className="max-h-[90vh] w-full max-w-lg overflow-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground" onClick={event => event.stopPropagation()}>
        <div className="flex items-center justify-between"><div><h2 className="text-lg font-semibold">Add staff</h2><p className="mt-1 text-sm text-muted-foreground">Set a role and permitted departments.</p></div><button type="button" disabled={busy} aria-label="Close dialog" onClick={() => setAdding(false)} className="rounded-md p-2 text-muted-foreground hover:bg-accent"><X className="h-4 w-4"/></button></div>
        <form onSubmit={create} className="mt-5 space-y-4">
          <label className="block text-sm font-medium">Staff username<input autoComplete="username" className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3" required value={username} onChange={event => setUsername(event.target.value)}/></label>
          <label className="block text-sm font-medium">Temporary password<input autoComplete="new-password" type="password" minLength={12} className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3" required value={password} onChange={event => setPassword(event.target.value)}/></label>
          <label className="block text-sm font-medium">Staff role<select value={role} onChange={event => setRole(event.target.value)} className="mt-2 h-11 w-full rounded-md border border-input bg-background px-3">{roleOptions}</select></label>
          {role !== 'ADMIN' && <fieldset className="rounded-md border border-border p-3"><legend className="px-1 text-sm font-medium">Departments this staff member can access</legend><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{DEPARTMENTS.map(department => <label key={department.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm"><input type="checkbox" checked={newDepartments.includes(department.id)} onChange={event => setNewDepartments(current => event.target.checked ? [...current, department.id] : current.filter(id => id !== department.id))}/>{department.shortName}</label>)}</div></fieldset>}
          {error && <p role="alert" className="text-sm text-critical">{error}</p>}
          {role !== 'ADMIN' && newDepartments.length === 0 && <p className="text-xs text-critical">Select at least one department.</p>}
          <button disabled={busy || (role !== 'ADMIN' && newDepartments.length === 0)} className="h-11 w-full rounded-md bg-primary font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Creating…' : 'Create staff account'}</button>
        </form>
      </section>
    </div>}
    {departmentUser && <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-overlay p-4" onClick={() => !busy && setDepartmentUser(null)}>
      <section role="dialog" aria-modal="true" aria-label={`Set departments for ${departmentUser.username}`} className="w-full max-w-lg rounded-lg border border-border bg-popover p-6 text-popover-foreground" onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Department access</h2><p className="mt-2 text-sm text-muted-foreground">Choose which departments {departmentUser.display_name} can access.</p></div><button type="button" disabled={busy} aria-label="Close dialog" onClick={() => setDepartmentUser(null)} className="rounded-md p-2 text-muted-foreground hover:bg-accent"><X className="h-4 w-4"/></button></div>
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">{DEPARTMENTS.map(department => <label key={department.id} className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm"><input type="checkbox" checked={departmentDraft.includes(department.id)} onChange={event => setDepartmentDraft(current => event.target.checked ? [...current, department.id] : current.filter(id => id !== department.id))}/>{department.shortName}</label>)}</div>
        {departmentDraft.length === 0 && <p className="mt-3 text-xs text-critical">Select at least one department.</p>}
        {error && <p role="alert" className="mt-3 text-sm text-critical">{error}</p>}
        <div className="mt-6 flex justify-end gap-3"><button type="button" disabled={busy} onClick={() => setDepartmentUser(null)} className="rounded-md border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={busy || departmentDraft.length === 0} onClick={() => void saveDepartments()} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Saving…' : 'Save departments'}</button></div>
      </section>
    </div>}
    {accountToDelete && <div className="fixed inset-0 z-[1400] flex items-center justify-center bg-overlay p-4" onClick={() => !busy && setAccountToDelete(null)}>
      <section role="dialog" aria-modal="true" aria-label="Delete staff account" className="w-full max-w-lg rounded-lg border border-border bg-popover p-6 text-popover-foreground" onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-4"><div><h2 className="text-lg font-semibold">Delete staff account?</h2><p className="mt-3 text-sm leading-6">Delete <strong>{accountToDelete.display_name}</strong> ({accountToDelete.username})? They will lose access. Audit entries will remain with the deleted account’s identity removed.</p></div><button type="button" disabled={busy} aria-label="Close dialog" onClick={() => setAccountToDelete(null)} className="rounded-md p-2 text-muted-foreground hover:bg-accent"><X className="h-4 w-4"/></button></div>
        {error && <p role="alert" className="mt-4 text-sm text-critical">{error}</p>}
        <div className="mt-6 flex justify-end gap-3"><button type="button" disabled={busy} onClick={() => setAccountToDelete(null)} className="rounded-md border border-border px-4 py-2 text-sm">Cancel</button><button type="button" disabled={busy} onClick={() => void deleteAccount()} className="rounded-md bg-critical px-4 py-2 text-sm font-medium text-critical-foreground disabled:opacity-50">{busy ? 'Deleting…' : 'Delete account'}</button></div>
      </section>
    </div>}
  </div>;
}
