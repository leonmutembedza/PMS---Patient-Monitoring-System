import { useEffect, useState, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { X } from 'lucide-react';
import { AuditEvent, UserSummary } from '../types';

interface AdminPanelProps { onClose: () => void; }

export function AdminPanel({ onClose }: AdminPanelProps) {
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [showAudit, setShowAudit] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('CLINICIAN');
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
      await invoke('create_user', { username, password, displayName, role });
      setUsername(''); setDisplayName(''); setPassword('');
      await refresh();
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  };

  const changeRole = async (userId: string, nextRole: string) => {
    try { await invoke('set_user_role', { userId, role: nextRole }); await refresh(); }
    catch (reason) { setError(String(reason)); }
  };

  return <div className="fixed inset-0 z-[1300] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
    <section className="w-full max-w-3xl max-h-[90vh] overflow-auto border border-surface-border bg-surface-1 p-5 text-text-primary" onClick={(event) => event.stopPropagation()}>
      <header className="mb-5 flex items-center justify-between border-b border-surface-border pb-3">
        <div><p className="text-xs uppercase tracking-widest text-alarm-low">Administration</p><h2 className="text-lg font-semibold">Users and roles</h2></div>
        <button onClick={onClose} className="p-1 text-text-muted hover:text-text-primary" aria-label="Close administration"><X className="h-4 w-4" /></button>
      </header>
      <form onSubmit={create} className="grid grid-cols-1 gap-3 border-b border-surface-border pb-5 md:grid-cols-5">
        <input placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} required className="border border-surface-border bg-surface-0 p-2" />
        <input placeholder="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} required className="border border-surface-border bg-surface-0 p-2" />
        <input type="password" placeholder="Password (12+ chars)" minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} required className="border border-surface-border bg-surface-0 p-2" />
        <select value={role} onChange={(e) => setRole(e.target.value)} className="border border-surface-border bg-surface-0 p-2"><option>CLINICIAN</option><option>ADMIN</option></select>
        <button disabled={busy} className="bg-alarm-low px-3 py-2 font-semibold text-white disabled:opacity-50">Create user</button>
      </form>
      {error && <p className="my-3 border border-alarm-high bg-alarm-high-surface p-2 text-sm text-alarm-high">{error}</p>}
      <div className="mt-4 overflow-hidden border border-surface-border">
        <div className="grid grid-cols-[1fr_1fr_1fr_8rem] gap-3 bg-surface-2 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-text-secondary"><span>User</span><span>Display name</span><span>Status</span><span>Role</span></div>
        {users.map((user) => <div key={user.user_id} className="grid grid-cols-[1fr_1fr_1fr_8rem] items-center gap-3 border-t border-surface-border px-3 py-2 text-sm"><span>{user.username}</span><span>{user.display_name}</span><span className="text-text-secondary">{user.status}</span><select value={user.roles[0] ?? 'CLINICIAN'} onChange={(e) => void changeRole(user.user_id, e.target.value)} className="border border-surface-border bg-surface-0 p-1 text-xs"><option>CLINICIAN</option><option>ADMIN</option></select></div>)}
      </div>
      <button onClick={() => { setShowAudit((value) => !value); if (!showAudit) void refreshAudit(); }} className="mt-5 text-sm text-alarm-low underline">{showAudit ? 'Hide audit log' : 'View audit log'}</button>
      {showAudit && <div className="mt-2 max-h-56 overflow-auto border border-surface-border text-xs">{auditEvents.map((event) => <div key={event.id} className="grid grid-cols-[10rem_1fr_1fr] gap-3 border-b border-surface-border px-3 py-2"><span className="text-text-muted">{event.created_at}</span><span className="font-mono">{event.action}</span><span>{event.resource_type ?? 'system'}{event.resource_id ? ` / ${event.resource_id}` : ''}</span></div>)}</div>}
    </section>
  </div>;
}
