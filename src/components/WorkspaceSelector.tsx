import { ArrowRight, CalendarDays, HeartPulse, LockKeyhole, LogOut, Settings } from 'lucide-react';
import type { ReactNode } from 'react';
import type { UserSession } from '../types';

const workspaces = [
  {
    id: 'monitoring', title: 'Patient Monitoring System', icon: HeartPulse,
    description: 'Review vital signs, waveforms and clinical alerts across your departments.',
    accent: 'var(--primary)',
  },
  {
    id: 'management', title: 'Patient Management System', icon: CalendarDays,
    description: 'Manage patient records, schedule visits and coordinate daily clinic operations.',
    accent: 'var(--success)',
  },
] as const;

export type Workspace = typeof workspaces[number]['id'];

export function hasWorkspace(session: UserSession, workspace: Workspace) {
  return session.permissions.includes(`${workspace}:read`) && session.departments.length > 0;
}

interface Props {
  session: UserSession;
  appearance: ReactNode;
  onChoose: (workspace: Workspace) => void;
  onLogout: () => void;
  onAdmin: () => void;
}

export function WorkspaceSelector({ session, appearance, onChoose, onLogout, onAdmin }: Props) {
  return <div className="flex min-h-screen flex-col bg-background text-foreground">
    <header className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2 sm:px-8">
      <div className="flex items-center gap-3"><img src="/pms-icon-128.png" width={40} height={40} alt=""/><strong className="text-xl">PMS</strong></div>
      <div className="flex items-center gap-2 text-sm">
        {appearance}
        {session.permissions.includes('administration:manage') &&
          <button onClick={onAdmin} className="flex items-center gap-2 rounded-lg px-3 py-2 hover:bg-accent"><Settings size={16}/> Settings</button>}
        <button onClick={onLogout} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 hover:bg-accent"><LogOut size={16}/>Sign out</button>
      </div>
    </header>
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-5 py-12 sm:px-10">
      <p className="text-sm text-muted-foreground">Signed in as <strong className="font-medium text-foreground">{session.display_name}</strong></p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Choose a workspace</h1>
      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {workspaces.map(({ id, title, icon: Icon, description, accent }) => {
          const enabled = hasWorkspace(session, id);
          return <button key={id} disabled={!enabled} onClick={() => onChoose(id)}
            className="group flex flex-col overflow-hidden rounded-2xl border border-border bg-card text-left shadow-sm transition enabled:hover:border-primary enabled:hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-70">
            <span className="flex w-full items-center gap-7 px-7 py-6" style={{ color: accent, background: `color-mix(in srgb, ${accent} 7%, transparent)` }}>
              <Icon size={34} strokeWidth={1.6} aria-hidden="true"/>
              <svg aria-hidden="true" viewBox="0 0 220 54" className="ml-auto w-2/3 max-w-64" fill="none" stroke="currentColor">
                {id === 'monitoring' ?
                  <path strokeWidth="1.8" strokeLinejoin="round" d="M0 32h25q6 -10 12 0h9l5 8 6 -37 6 46 5 -17h14q9 -17 18 0h31q6 -10 12 0h9l5 8 6 -37 6 46 5 -17h14q9 -17 18 0h15"/> :
                  <g strokeWidth="1.5">
                    <path d="M0 9H220 M0 27H220 M0 45H220" strokeDasharray="3 4" opacity=".4"/>
                    <path d="M18 9H70 M107 9H144 M73 27H121 M150 27H200 M37 45H93 M125 45H159" strokeWidth="9" strokeLinecap="round" opacity=".65"/>
                  </g>}
              </svg>
            </span>
            <span className="flex w-full flex-1 flex-col p-7">
              <span className="text-xl font-semibold">{title}</span>
              <span className="mb-9 mt-3 max-w-sm text-base leading-relaxed text-muted-foreground">{description}</span>
              <span className="mt-auto flex items-center gap-2 text-sm font-semibold" style={{ color: accent }}>
                {enabled ? <>Open {id}<ArrowRight size={17} className="transition-transform group-hover:translate-x-1"/></> :
                  <><LockKeyhole size={15}/>Ask an administrator for access</>}
              </span>
            </span>
          </button>;
        })}
      </div>
      <p className="mt-6 text-sm text-muted-foreground">Synthetic data only. Alerts are visible only inside Patient Monitoring.</p>
    </main>
  </div>;
}
