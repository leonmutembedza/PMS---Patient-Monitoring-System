import { Pause, Play, RotateCcw, Wifi, Settings2, CheckCircle2, LayoutGrid } from 'lucide-react';
import { WorkspaceSelector, hasWorkspace, type Workspace } from './components/WorkspaceSelector';
import { ManagementApp } from './management/ManagementApp';
import { formatSimulationTime } from './services/monitoringFormat';
import { PatientSearch } from './components/PatientSearch';
import { PatientDetail } from './components/PatientDetail';
import { ArrowRight, Eye, EyeOff, LockKeyhole, Moon, Sun, Sparkles, Search, FileClock, Users, Bell, CircleGauge, OctagonAlert, ChevronDown } from 'lucide-react';
import { useState, useEffect, useMemo, useCallback, type FormEvent } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { FilterBar, FilterType } from './components/FilterBar';
import { PatientRoster } from './components/PatientRoster';
import { Sidebar, DEPARTMENTS } from './components/Sidebar';
import { DepartmentDirectory, useDirectory } from './components/DepartmentDirectory';
import { MenuDialogs } from './components/MenuDialogs';
import { AdminPanel, staffRoles } from './components/AdminPanel';
import { AiSettingsDialog } from './components/AiSettingsDialog';
import { exportPatientCsv, exportDepartmentCsv } from './services/exportService';
import { cycleAppearance, readAppearance, shouldCycleAppearance, type Appearance } from './services/appearance';
import { getHighRiskPatients, getPatientDepartment } from './services/highRiskPatients';
import {
  WardSimulationState,
  PatientSummary,
  PatientCohortRecord,
  DepartmentId,
  UserSession,
} from './types';

function useAppearance() {
  const [theme, setTheme] = useState<Appearance>(() => readAppearance(localStorage.getItem('pms-theme')));
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      const editableTarget = target instanceof HTMLElement &&
        (target.isContentEditable || Boolean(target.closest('input, textarea, select, [role="textbox"]')));
      if (!shouldCycleAppearance({
        key: event.key,
        repeat: event.repeat,
        composing: event.isComposing,
        defaultPrevented: event.defaultPrevented,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        shiftKey: event.shiftKey,
        editableTarget,
      })) return;
      event.preventDefault();
      setTheme(cycleAppearance);
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    document.documentElement.classList.toggle('liquid-glass', theme === 'glass');
    localStorage.setItem('pms-theme', theme);
  }, [theme]);
  return [theme, setTheme] as const;
}

function AppearanceButton({ theme, setTheme }: { theme: Appearance; setTheme: (theme: Appearance) => void }) {
  const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'Liquid Glass' : 'light';
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Sparkles;
  return <button type="button" aria-label={`Appearance: ${theme === 'glass' ? 'Liquid Glass' : theme}. Switch to ${next}.`} title={`Appearance: ${theme === 'glass' ? 'Liquid Glass' : theme} · click for ${next}`} onClick={() => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'glass' : 'light')} className="rounded-lg p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground"><Icon size={18}/></button>;
}

function Brand() {
  return <div className="flex items-center gap-3"><img src="/pms-icon-128.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0" /><strong className="text-xl">PMS</strong><span className="hidden text-sm text-muted-foreground sm:inline">Patient Monitor</span></div>;
}

function MonitoringApp({ session, onLogout, onSwitch, initialPatient, theme, setTheme }: {
  session: UserSession; onLogout: () => void; onSwitch: () => void; initialPatient?: string;
  theme: Appearance; setTheme: (theme: Appearance) => void;
}) {
  const [simulationState, setSimulationState] = useState<WardSimulationState | null>(null);
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [cohorts, setCohorts] = useState<Record<string, PatientCohortRecord>>({});
  const [filterSeverity, setFilterSeverity] = useState<FilterType>('ALL');
  const [query, setQuery] = useState('');

  const [activeDialog, setActiveDialog] = useState<string | null>(null);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [isAiSettingsOpen, setIsAiSettingsOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  // PMS: Left-Hand Collapsible Department Navigation State
  const [selectedDepartment, setSelectedDepartment] = useState<DepartmentId>(() => session.departments[0] ?? 'ICU');
  const [workspace, setWorkspace] = useState<'overview' | 'department'>('overview');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);

  // Safety UX: Sort freezing to avoid jumpy layouts during clinician interaction
  const [isSortFrozen, setIsSortFrozen] = useState(false);
  const [frozenPatients, setFrozenPatients] = useState<PatientSummary[] | null>(null);
  const [hasPendingReorder, setHasPendingReorder] = useState(false);
  const {departments:allowedDepartments} = useDirectory();

  useEffect(() => {
    if (allowedDepartments.length > 0 && !allowedDepartments.some(department => department.id === selectedDepartment)) {
      setSelectedDepartment(allowedDepartments[0].id);
      setSelectedPatientId(null);
      setQuery('');
    }
  }, [allowedDepartments, selectedDepartment]);

  // Audit trail for alarm acknowledgment (Clinical Safety Requirement)
  const [auditTrail, setAuditTrail] = useState<Record<string, { role: string; time: string }>>({});

  // 1. Initial State & Real-time Tauri IPC Subscription
  useEffect(() => {
    let active = true;
    invoke<WardSimulationState>('get_ward_state')
      .then((state) => {
        if (!active) return;
        setSimulationState(state);
        const linked = state.patients.find(patient => patient.id === initialPatient);
        if (linked) {
          setSelectedDepartment(getPatientDepartment(linked));
          setWorkspace('department');
          setSelectedPatientId(linked.id);
        }
        // Pre-fetch all cohort trajectories for sparklines and timeline analysis
        state.patients.forEach((p) => {
          invoke<PatientCohortRecord | null>('get_patient_details', { patientId: p.id }).then((rec) => {
            if (active && rec) {
              setCohorts((prev) => ({ ...prev, [p.id]: rec }));
            }
          });
        });
      })
      .catch((err) => console.error('Failed to load initial ward state:', err));

    const unlistenPromise = getCurrentWebviewWindow().listen<WardSimulationState>(`simulation-update-${session.session_id}`, (event) => {
      if (active) setSimulationState(event.payload);
    });

    return () => {
      active = false;
      unlistenPromise.then((unlisten) => unlisten()).catch(console.error);
    };
  }, [session.session_id, initialPatient]);

  // Update frozen vs live patient order
  useEffect(() => {
    if (!simulationState) return;

    if (isSortFrozen) {
      if (!frozenPatients) {
        setFrozenPatients(simulationState.patients);
      } else {
        // Check if ranking order has diverged
        const orderChanged = simulationState.patients.some(
          (p, idx) => frozenPatients[idx]?.id !== p.id
        );
        if (orderChanged) {
          setHasPendingReorder(true);
        }
        // Update the patient states in-place without re-sorting
        setFrozenPatients((prev) => {
          if (!prev) return simulationState.patients;
          return prev.map((oldP) => {
            const updated = simulationState.patients.find((p) => p.id === oldP.id);
            return updated || oldP;
          });
        });
      }
    } else {
      setFrozenPatients(null);
      setHasPendingReorder(false);
    }
  }, [simulationState, isSortFrozen]);

  const handleApplyPendingReorder = () => {
    if (simulationState) {
      setFrozenPatients(simulationState.patients);
      setHasPendingReorder(false);
    }
  };

  const handleToggleFreezeSort = () => {
    if (isSortFrozen) {
      setIsSortFrozen(false);
      setFrozenPatients(null);
      setHasPendingReorder(false);
    } else {
      setIsSortFrozen(true);
      if (simulationState) {
        setFrozenPatients(simulationState.patients);
      }
    }
  };

  // 2. Playback Commands
  const handleTogglePlay = async () => {
    if (!simulationState || !session.permissions.includes('playback:manage')) return;
    try {
      const updated = await invoke<WardSimulationState>('set_playback', {
        isPlaying: !simulationState.is_playing,
        speed: simulationState.speed_multiplier,
      });
      setSimulationState(updated);
    } catch (e) {
      console.error(e);
    }
  };

  // 3. Clinical Alert Actions with Audit Logging
  const handleAcknowledge = async (alertId: string) => {
    if (!session.permissions.includes('alerts:acknowledge')) return;
    try {
      const updated = await invoke<WardSimulationState>('acknowledge_alert', { alertId });
      setSimulationState(updated);

      // Audit trail record
      const currentMin = simulationState?.current_time_offset_min ?? 0;
      const hours = Math.floor(currentMin / 60);
      const minutes = currentMin % 60;
      const timeStr = `T+${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;

      setAuditTrail((prev) => ({
        ...prev,
        [alertId]: { role: session.roles.join(', '), time: timeStr },
      }));
    } catch (e) {
      console.error(e);
    }
  };

  const handleSnooze = async (alertId: string, minutes: number) => {
    try {
      const updated = await invoke<WardSimulationState>('snooze_alert', { alertId, minutes });
      setSimulationState(updated);
    } catch (e) {
      console.error(e);
    }
  };

  // 4. Department Filtering & Live Multi-Department Calculations
  const currentDeptMeta = useMemo(() => {
    return allowedDepartments.find((d) => d.id === selectedDepartment) || allowedDepartments[0] || DEPARTMENTS[0];
  }, [allowedDepartments, selectedDepartment]);

  // Handler for switching departments - clears previous patient if not in selected department
  const handleSelectDepartment = useCallback((deptId: DepartmentId) => {
    if (!allowedDepartments.some(department => department.id === deptId)) return;
    setSelectedDepartment(deptId);
    setWorkspace('department');
    setQuery('');
    if (selectedPatientId && simulationState?.patients) {
      const currentPatient = simulationState.patients.find((p) => p.id === selectedPatientId);
      // If current patient doesn't belong to the newly selected department, clear selection
      if (currentPatient && (currentPatient.department || 'ICU') !== deptId) {
        setSelectedPatientId(null);
      }
    }
  }, [allowedDepartments, selectedPatientId, simulationState?.patients]);

  // Calculate per-department counts for the sidebar
  const departmentCounts = useMemo(() => {
    const allPatients = simulationState?.patients || [];
    const countsMap: Record<DepartmentId, { total: number; critical: number; warning: number; unreliable: number; hasData: boolean }> = {
      ICU: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: true },
      ED: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
      WARD: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
      SURG: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
      CARD: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
      NEURO: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
      OTHER: { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: false },
    };

    for (const {id} of allowedDepartments) {
      countsMap[id] ??= {total:0,critical:0,warning:0,unreliable:0,hasData:false};
    }
    countsMap[selectedDepartment] ??= {total:0,critical:0,warning:0,unreliable:0,hasData:false};
    allPatients.forEach((p) => {
      const d = (p.department as DepartmentId) || 'ICU';
      if (!countsMap[d]) {
        countsMap[d] = { total: 0, critical: 0, warning: 0, unreliable: 0, hasData: true };
      }
      countsMap[d].total += 1;
      countsMap[d].hasData = true;
      if (p.current_snapshot.news2.total >= 7) countsMap[d].critical += 1;
      else if (p.current_snapshot.news2.total >= 5) countsMap[d].warning += 1;
      if (p.current_snapshot.confidence === 'UNRELIABLE') countsMap[d].unreliable += 1;
    });

    return countsMap;
  }, [simulationState?.patients,allowedDepartments,selectedDepartment]);

  // Filter patients by selected department first
  const departmentPatients = useMemo(() => {
    const list = isSortFrozen && frozenPatients ? frozenPatients : simulationState?.patients || [];
    return list.filter((p) => (p.department || 'ICU') === selectedDepartment);
  }, [isSortFrozen, frozenPatients, simulationState?.patients, selectedDepartment]);

  // Apply acuity severity filter on department patients
  const displayedPatients = useMemo(() => {
    const term = query.trim().toLowerCase();
    return departmentPatients.filter((p) => {
      if (term && ![p.name, p.bed, p.id, p.admission_diagnosis].some(value => value.toLowerCase().includes(term))) return false;
      if (filterSeverity === 'CRITICAL') return p.current_snapshot.news2.total >= 7;
      if (filterSeverity === 'UNRELIABLE') return p.current_snapshot.confidence === 'UNRELIABLE';
      return true;
    });
  }, [departmentPatients, filterSeverity, query]);

  // Dynamic counts for current department filter bar
  const counts = useMemo(() => {
    return {
      all: departmentPatients.length,
      critical: departmentPatients.filter((p) => p.current_snapshot.news2.total >= 7).length,
      unreliable: departmentPatients.filter((p) => p.current_snapshot.confidence === 'UNRELIABLE').length,
    };
  }, [departmentPatients]);

  // 5. Vital History Generation for Sparklines
  const vitalHistories = useMemo(() => {
    const result: Record<string, {
      hr: (number | null)[];
      sbp: (number | null)[];
      spo2: (number | null)[];
      rr: (number | null)[];
      temp: (number | null)[];
    }> = {};

    const currentMin = simulationState?.current_time_offset_min ?? 0;

    Object.entries(cohorts).forEach(([pId, cohort]) => {
      const trajectoryUntilNow = cohort.baseline_trajectory.filter(
        (snap) => snap.time_offset_min <= currentMin
      );
      // Take up to last 5 observation snapshots
      const recent = trajectoryUntilNow.slice(-5);
      result[pId] = {
        hr: recent.map((s) => s.vitals.heart_rate),
        sbp: recent.map((s) => s.vitals.systolic_bp),
        spo2: recent.map((s) => s.vitals.spo2),
        rr: recent.map((s) => s.vitals.resp_rate),
        temp: recent.map((s) => s.vitals.temp_c),
      };
    });

    return result;
  }, [cohorts, simulationState?.current_time_offset_min]);

  // 6. Keyboard Navigation (Clinical Accessibility)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeDialog === 'SEARCH_PATIENT' && e.key === 'Escape') setActiveDialog(null);
      const target = e.target;
      const isInteractiveTarget = target instanceof HTMLElement && (
        target.isContentEditable ||
        Boolean(target.closest('input, textarea, select, button, [role="textbox"]'))
      );
      if (activeDialog || isAdminPanelOpen || isInteractiveTarget) {
        return;
      }

      if (e.key === '?') setActiveDialog('SHORTCUTS');
      if (e.key === 'Escape') {
        setSelectedPatientId(null);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (displayedPatients.length === 0) return;
        const currentIndex = displayedPatients.findIndex((p) => p.id === selectedPatientId);
        const nextIndex = currentIndex < displayedPatients.length - 1 ? currentIndex + 1 : 0;
        setSelectedPatientId(displayedPatients[nextIndex].id);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (displayedPatients.length === 0) return;
        const currentIndex = displayedPatients.findIndex((p) => p.id === selectedPatientId);
        const prevIndex = currentIndex > 0 ? currentIndex - 1 : displayedPatients.length - 1;
        setSelectedPatientId(displayedPatients[prevIndex].id);
      } else if (e.key === 'Enter') {
        if (!selectedPatientId && displayedPatients.length > 0) {
          setSelectedPatientId(displayedPatients[0].id);
        }
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFilterSeverity((prev) => {
          if (prev === 'ALL') return 'CRITICAL';
          if (prev === 'CRITICAL') return 'UNRELIABLE';
          return 'ALL';
        });
      } else if (e.key.toLowerCase() === 'a') {
        // Quick acknowledge active alert
        const targetPatient = displayedPatients.find((p) => p.id === selectedPatientId) || displayedPatients.find((p) => p.active_alerts.length > 0);
        if (targetPatient) {
          const unackAlert = targetPatient.active_alerts.find((a) => !a.acknowledged);
          if (unackAlert) {
            handleAcknowledge(unackAlert.id);
          }
        }
      } else if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setActiveDialog('SEARCH_PATIENT');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setIsSidebarCollapsed((prev) => !prev);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        if (!document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        } else {
          document.exitFullscreen().catch(() => {});
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        setActiveDialog('PREFERENCES');
      } else if ((e.ctrlKey || e.metaKey) && e.key === '1') {
        e.preventDefault();
        setFilterSeverity('ALL');
      } else if ((e.ctrlKey || e.metaKey) && e.key === '2') {
        e.preventDefault();
        setActiveDialog('SEARCH_PATIENT');
      } else if ((e.ctrlKey || e.metaKey) && e.key === '3') {
        e.preventDefault();
        setFilterSeverity('CRITICAL');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [displayedPatients, selectedPatientId, handleTogglePlay, activeDialog, isAdminPanelOpen]);

  const isPlaying = simulationState?.is_playing ?? false;
  const speed = simulationState?.speed_multiplier ?? 1;
  async function updateReplay(command: string, args: Record<string, number | boolean>) {
    setSimulationState(await invoke<WardSimulationState>(command, args));
  }
  const selectedPatient = departmentPatients.find(patient => patient.id === selectedPatientId);
  const highRiskPatients = getHighRiskPatients(simulationState?.patients ?? []);
  const simulationMinute = simulationState?.current_time_offset_min ?? 0;

  return (
    <div
      className={`h-screen flex flex-col overflow-hidden select-none bg-surface-0 text-text-primary font-sans ${theme === 'light' ? 'clinical-light' : theme === 'glass' ? 'liquid-glass' : ''} text-xs`}
    >
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 lg:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <Brand />
          <span className="ml-2 hidden items-center gap-1.5 border-l border-border pl-3 text-xs font-medium text-muted-foreground sm:inline-flex"><span className="h-1.5 w-1.5 rounded-full bg-warning" />Simulated data</span>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button type="button" aria-label="Find a patient" onClick={() => setActiveDialog('SEARCH_PATIENT')} className="flex items-center rounded-lg border border-input bg-background px-3 py-2 text-left text-muted-foreground transition-colors hover:border-primary/30 hover:text-foreground sm:w-64">
            <Search className="h-4 w-4 shrink-0" /><span className="ml-2 hidden flex-1 text-xs sm:block">Find patient or bed…</span><kbd className="ml-3 hidden rounded border border-border bg-surface-subtle px-1.5 py-0.5 text-xs sm:block">Ctrl K</kbd>
          </button>
          <button type="button" aria-label="Switch workspace" title="Switch workspace" onClick={onSwitch} className="flex items-center gap-2 rounded-lg p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground"><LayoutGrid size={18}/><span className="hidden lg:inline">Switch workspace</span></button>
          <AppearanceButton theme={theme} setTheme={setTheme}/>
          <button type="button" aria-label="Alert acknowledgement log" onClick={() => setActiveDialog('AUDIT_LOG')} className="hidden rounded-lg p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground md:block"><FileClock size={18}/></button>
          <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsNotificationsOpen(false); }}>
            <button type="button" aria-haspopup="menu" aria-expanded={isNotificationsOpen} onClick={() => setIsNotificationsOpen(value => !value)} className="relative rounded-lg p-2.5 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`${highRiskPatients.length} high risk patients`} title="High risk patients">
              <Bell size={18}/>{highRiskPatients.length > 0 && <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-critical px-1 text-xs font-bold text-critical-foreground ring-2 ring-card">{highRiskPatients.length}</span>}
            </button>
            {isNotificationsOpen && <div role="menu" aria-label="High risk patients" className="absolute right-0 top-full z-[100] mt-2 max-h-[min(70vh,28rem)] w-80 overflow-y-auto rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-2xl">
              <div className="border-b border-border px-3 py-2"><p className="text-sm font-semibold">High risk patients</p><p className="mt-0.5 text-xs text-muted-foreground">Select a patient to open their department and details.</p></div>
              {highRiskPatients.length ? highRiskPatients.map(({ patient, alert }) => <button key={patient.id} type="button" role="menuitem" onClick={() => {
                setSelectedDepartment(getPatientDepartment(patient));
                setWorkspace('department');
                setSelectedPatientId(patient.id);
                setIsNotificationsOpen(false);
              }} className="mt-1 flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-critical" />
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{patient.name}</span><span className="mt-0.5 block text-xs text-muted-foreground">{patient.department || 'ICU'} · Bed {patient.bed}</span><span className="mt-1 block truncate text-xs text-critical">{alert?.title ?? `NEWS2 score ${patient.current_snapshot.news2.total}`}</span></span>
                <span className="shrink-0 rounded-md bg-critical-soft px-1.5 py-0.5 text-xs font-semibold text-critical">{patient.current_snapshot.news2.total}</span>
              </button>) : <p className="px-3 py-6 text-center text-sm text-muted-foreground">No patients currently meet the high risk criteria.</p>}
            </div>}
          </div>
          <span className="mx-1 hidden h-6 w-px bg-border sm:block" />
          <div className="relative" onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsAccountMenuOpen(false); }}>
            <button type="button" aria-haspopup="menu" aria-expanded={isAccountMenuOpen} onClick={() => setIsAccountMenuOpen(value => !value)} className="flex items-center gap-2 rounded-lg p-1.5 text-left hover:bg-accent">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent text-xs font-bold text-primary">{session.display_name.slice(0, 2).toUpperCase()}</span>
              <span className="hidden xl:block"><span className="block text-xs font-semibold">{session.display_name}</span><span className="block text-xs text-muted-foreground">{staffRoles[session.roles[0]]}</span></span>
              <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
            </button>
            {isAccountMenuOpen && <div role="menu" className="absolute right-0 top-full z-[100] mt-2 w-52 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
              <div className="border-b border-border px-3 py-2"><p className="truncate text-sm font-medium">{session.display_name}</p><p className="mt-1 text-xs text-muted-foreground">{staffRoles[session.roles[0]]}</p></div>
              {session.permissions.includes('administration:manage') && <button type="button" role="menuitem" onClick={() => { setIsAccountMenuOpen(false); setIsAdminPanelOpen(true); }} className="mt-1 w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground">Settings</button>}
              {session.permissions.includes('insights:use') && <button type="button" role="menuitem" onClick={() => { setIsAccountMenuOpen(false); setIsAiSettingsOpen(true); }} className="mt-1 w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground">AI settings</button>}
              <button type="button" role="menuitem" onClick={() => { setIsAccountMenuOpen(false); onLogout(); }} className="mt-1 w-full rounded-md px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent hover:text-foreground">Sign out</button>
            </div>}
          </div>
        </div>
      </header>

      {/* 3. Main horizontal layout: Sidebar + Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Collapsible Department Navigation Sidebar */}
        <Sidebar departments={allowedDepartments} patients={simulationState?.patients ?? []} selected={selectedDepartment} onSelect={handleSelectDepartment} collapsed={isSidebarCollapsed} onToggle={() => setIsSidebarCollapsed(value => !value)} />

        <div className="flex-1 flex flex-col overflow-hidden min-w-0">
          <nav className="flex h-12 shrink-0 items-center gap-1 border-b border-border bg-card px-5 lg:px-7" aria-label="Monitoring views">
            <button type="button" onClick={() => { setSelectedPatientId(null); setWorkspace('overview'); }} aria-current={workspace === 'overview' ? 'page' : undefined} className={`border-b-2 px-4 py-3 text-sm font-medium ${workspace === 'overview' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>Overview</button>
            <button type="button" onClick={() => setWorkspace('department')} aria-current={workspace === 'department' ? 'page' : undefined} className={`border-b-2 px-4 py-3 text-sm font-medium ${workspace === 'department' ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>Departments</button>
          </nav>
          {workspace === 'department' ? <>
          <section className="shrink-0 border-b border-border bg-card px-5 pt-6 lg:px-7">
            <p className="text-xs text-muted-foreground">Patient monitoring / {selectedDepartment}</p>
            <h1 className="mt-2 text-2xl font-semibold">{currentDeptMeta.name}</h1>
            <select aria-label="Select department" className="mt-2 rounded-md border border-input bg-card p-2 lg:hidden" value={selectedDepartment} onChange={event => handleSelectDepartment(event.target.value as DepartmentId)}>{allowedDepartments.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
            <div className="mt-6 grid grid-cols-2 gap-y-5 pb-5 sm:grid-cols-4">
              {[
                {label:'Patients in unit', value:departmentPatients.length, Icon:Users, color:''},
                {label:'High risk', value:departmentCounts[selectedDepartment].critical, Icon:OctagonAlert, color:'text-critical'},
                {label:'Watch list', value:departmentCounts[selectedDepartment].warning, Icon:CircleGauge, color:'text-warning'},
                {label:'Unacknowledged alerts', value:departmentPatients.reduce((sum,p) => sum + p.active_alerts.filter(a => !a.acknowledged).length,0), Icon:Bell, color:''}
              ].map(({label,value,Icon,color}, index) => <div key={label} className={`min-w-0 ${index ? 'border-l border-border px-5' : 'pr-5'}`}><span className="flex items-center gap-2 text-xs text-muted-foreground"><Icon size={14} className={`shrink-0 ${color}`}/>{label}</span><strong className={`mt-2 block text-3xl font-semibold tabular-nums ${color}`}>{simulationState ? String(value).padStart(2,'0') : '—'}</strong></div>)}
            </div>
          </section>
          {/* 4. Roster Filter & Sort Control Bar */}
          <FilterBar
            searchField={<label className="relative"><Search className="absolute left-2.5 top-2.5 text-muted-foreground" size={14}/><input type="search" aria-label="Search patients in this department" placeholder="Search name or bed..." value={query} onChange={event => setQuery(event.target.value)} className="rounded-lg border border-input bg-background py-2 pl-8 pr-3 text-xs"/></label>}
            currentFilter={filterSeverity}
            onSelectFilter={(f) => setFilterSeverity(f)}
            counts={counts}
            isSortFrozen={isSortFrozen}
            onToggleFreezeSort={handleToggleFreezeSort}
            hasPendingReorder={hasPendingReorder}
            onApplyPendingReorder={handleApplyPendingReorder}
          />

          <div className="flex-1 flex overflow-hidden">
            {/* Patient Roster Table */}
            <PatientRoster
              patients={displayedPatients}
              selectedPatientId={selectedPatientId}
              onSelectPatient={(id) => setSelectedPatientId(id)}
              onAcknowledgeAlert={handleAcknowledge}
              canAcknowledgeAlerts={session.permissions.includes('alerts:acknowledge')}
              vitalHistories={vitalHistories}
              departmentName={currentDeptMeta.name}
              hasDepartmentFeed={departmentCounts[selectedDepartment]?.hasData ?? false}
            />

            {selectedPatient && <PatientDetail patient={selectedPatient} cohort={cohorts[selectedPatient.id]} simulationMinute={simulationMinute}
              canAcknowledge={session.permissions.includes('alerts:acknowledge')} canExport={session.permissions.includes('exports:create')}
              canUseInsights={session.permissions.includes('insights:use')}
              onClose={() => setSelectedPatientId(null)} onAcknowledge={handleAcknowledge} onSnooze={handleSnooze}
              onExport={() => exportPatientCsv(selectedPatient, currentDeptMeta.name, simulationMinute)} />}
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-4 py-2 text-xs">
            <span>{displayedPatients.length} of {departmentPatients.length} patients</span>
            <div className="flex flex-wrap items-center gap-3">
              {session.permissions.includes('exports:create') && <>
                <button disabled={!departmentPatients.length} onClick={() => exportDepartmentCsv(currentDeptMeta.name, departmentPatients, simulationMinute)}>Export department</button>
              </>}
            </div>
          </footer>
          </> : <section className="min-h-0 flex-1 overflow-y-auto bg-background px-5 py-8 lg:px-7">
            <div className="mx-auto max-w-7xl">
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
                <h1 className="text-2xl font-semibold">Overview</h1>
                <span className="text-xs text-muted-foreground">{simulationState ? `Simulation ${isPlaying ? 'running' : 'paused'} · ${formatSimulationTime(simulationMinute)}` : 'Loading department data…'}</span>
              </div>
              <div className="mt-7 grid gap-4 sm:grid-cols-2 2xl:grid-cols-3">
                {allowedDepartments.map(department => {
                  const stats = departmentCounts[department.id];
                  const patients = (simulationState?.patients ?? []).filter(patient => (patient.department || 'ICU') === department.id);
                  const unacknowledged = patients.reduce((total, patient) => total + patient.active_alerts.filter(alert => !alert.acknowledged).length, 0);
                  const Icon = department.icon;
                  return <button key={department.id} type="button" onClick={() => handleSelectDepartment(department.id)} className="group min-h-56 rounded-xl border border-border bg-card p-5 text-left shadow-sm transition hover:border-primary/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3"><span className="grid h-11 w-11 place-items-center rounded-lg bg-accent text-primary"><Icon className="h-5 w-5"/></span><div><h2 className="text-base font-semibold">{department.name}</h2><p className="mt-1 text-xs text-muted-foreground">{department.description}</p></div></div>
                      <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${stats.critical ? 'bg-critical-soft text-critical' : stats.warning ? 'bg-warning-soft text-warning' : 'bg-success-soft text-success'}`}>{stats.critical ? 'High risk' : stats.warning ? 'Watch list' : 'Stable'}</span>
                    </div>
                    <div className="mt-6 grid grid-cols-2 gap-4 border-t border-border pt-4 sm:grid-cols-4">
                      <div><p className="text-xs text-muted-foreground">Patients</p><p className="mt-1 text-2xl font-semibold tabular-nums">{stats.total.toString().padStart(2,'0')}</p></div>
                      <div><p className="text-xs text-muted-foreground">High risk</p><p className={`mt-1 text-2xl font-semibold tabular-nums ${stats.critical ? 'text-critical' : ''}`}>{stats.critical.toString().padStart(2,'0')}</p></div>
                      <div><p className="text-xs text-muted-foreground">Watch</p><p className={`mt-1 text-2xl font-semibold tabular-nums ${stats.warning ? 'text-warning' : ''}`}>{stats.warning.toString().padStart(2,'0')}</p></div>
                      <div><p className="text-xs text-muted-foreground">Open alerts</p><p className={`mt-1 text-2xl font-semibold tabular-nums ${unacknowledged ? 'text-critical' : ''}`}>{unacknowledged.toString().padStart(2,'0')}</p></div>
                    </div>
                    <p className="mt-4 text-xs text-muted-foreground">{stats.hasData ? `${stats.unreliable} with signal issues` : 'No observation feed'}<span className="float-right font-medium text-primary opacity-0 transition group-hover:opacity-100">Open department →</span></p>
                  </button>;
                })}
              </div>
            </div>
          </section>}
        </div>
      </div>


      <footer className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-3 py-2 lg:h-12 lg:flex-nowrap lg:py-0">
        <div className="hidden items-center gap-2 text-xs text-muted-foreground md:flex"><Wifi className="h-3.5 w-3.5 text-muted-foreground" /><span>Simulated telemetry</span><span className="text-border">|</span><span>Synthetic cohort</span></div>
        <fieldset disabled={!session.permissions.includes('playback:manage')} className="flex min-w-0 flex-1 items-center justify-center gap-2 sm:gap-3 disabled:opacity-60">
          <button type="button" aria-label={isPlaying ? "Pause replay" : "Play replay"} title={isPlaying ? "Pause replay" : "Play replay"} onClick={() => handleTogglePlay()} className="flex h-8 w-8 items-center justify-center rounded-md border border-border text-foreground hover:bg-accent">{isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}</button>
          <span className="text-sm font-semibold tabular-nums">{formatSimulationTime(simulationMinute)}</span>
          <input type="range" min="0" max={1440} value={simulationMinute} onChange={(event) => updateReplay('scrub_time', { targetMinute: Number(event.target.value) })} className="hidden min-w-24 max-w-64 flex-1 sm:block" aria-label="Replay timeline" />
          <button type="button" onClick={() => updateReplay('set_playback', { isPlaying, speed: speed === 1 ? 2 : speed === 2 ? 5 : speed === 5 ? 10 : 1 })} className="rounded-md border border-border px-2 py-1 text-xs font-semibold tabular-nums text-muted-foreground" title="Change replay speed">{speed}×</button>
          <button type="button" onClick={async () => { await updateReplay('set_playback', { isPlaying: false, speed }); await updateReplay('scrub_time', { targetMinute: 0 }); }} className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground" title="Reset replay" aria-label="Reset replay"><RotateCcw className="h-3.5 w-3.5" /></button>
        </fieldset>
        <div className="hidden items-center gap-3 md:flex"><button type="button" onClick={() => setActiveDialog('PREFERENCES')} className="text-muted-foreground hover:text-foreground" title="Monitoring preferences" aria-label="Open monitoring preferences"><Settings2 className="h-3.5 w-3.5" /></button><button type="button" onClick={() => setActiveDialog('SHORTCUTS')} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"><CheckCircle2 className="h-3.5 w-3.5 text-success" />Shortcuts <kbd className="rounded border border-border px-1 py-0.5">?</kbd></button></div>
      </footer>

      <PatientSearch dialog={activeDialog === 'SEARCH_PATIENT' ? 'search' : null} patients={departmentPatients} onSelectPatient={setSelectedPatientId} onClose={() => setActiveDialog(null)} />
      {/* 6. Centralized Menu Dialogs & Modals */}
      <MenuDialogs
        dialogType={activeDialog === 'SEARCH_PATIENT' ? null : activeDialog}
        onClose={() => setActiveDialog(null)}
        departmentName={currentDeptMeta.name}
        departmentStats={departmentCounts[selectedDepartment]}
        auditTrail={auditTrail}
      />
      {isAdminPanelOpen && <AdminPanel currentUserId={session.user_id} onClose={() => setIsAdminPanelOpen(false)} appearance={<AppearanceButton theme={theme} setTheme={setTheme}/>}/>}
      {isAiSettingsOpen && <AiSettingsDialog onClose={() => setIsAiSettingsOpen(false)} />}
    </div>
  );
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (session: UserSession) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('System Administrator');
  const [isBootstrap, setIsBootstrap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [linkGoogle, setLinkGoogle] = useState(false);
  const [googlePending, setGooglePending] = useState(false);
  async function googleSignIn() {
    if (linkGoogle && (!username.trim() || !password)) {
      setError('Enter your existing staff username and password to link your account.');
      return;
    }
    setError(null);
    setBusy(true);
    setGooglePending(true);
    try {
      onAuthenticated(await invoke<UserSession>('login_google', { credentials: linkGoogle ? [username, password] : null }));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
      setGooglePending(false);
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (isBootstrap) {
        await invoke('bootstrap_admin', { username, password, displayName });
      }
      const session = await invoke<UserSession>('login', { username, password });
      onAuthenticated(session);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  };

  const [visible, setVisible] = useState(false);
  const [theme,setTheme] = useAppearance();
  const field = "mt-2 h-12 w-full rounded-md border border-input bg-card px-3 text-sm";
  return <div className="flex min-h-screen flex-col bg-background text-foreground">
    <header className="flex h-20 items-center justify-between border-b border-border px-6 sm:px-10"><Brand/><AppearanceButton theme={theme} setTheme={setTheme}/></header>
    <main className="flex flex-1 items-center justify-center px-6 py-12"><div className="w-full max-w-sm">
      <span className="mb-6 grid h-12 w-12 place-items-center rounded-md border border-border bg-card text-primary"><LockKeyhole/></span>
      <p className="mb-2 text-xs font-medium uppercase text-muted-foreground">Clinical workspace</p>
      <h1 className="text-3xl font-semibold">{isBootstrap ? 'Create administrator' : 'Staff sign-in'}</h1>
      <p className="mt-3 text-sm text-muted-foreground">Sign in to your patient monitoring workspace.</p>
      <form className="mt-8 space-y-5" onSubmit={submit}>
        {isBootstrap && <label className="block text-sm font-medium">Display name<input className={field} required value={displayName} onChange={e => setDisplayName(e.target.value)}/></label>}
        <label className="block text-sm font-medium">Username<input className={field} required autoComplete="username" value={username} onChange={e => setUsername(e.target.value)}/></label>
        <div className="relative"><label className="block text-sm font-medium">Password<input className={field + ' pr-12'} required minLength={isBootstrap ? 12 : undefined} type={visible ? 'text' : 'password'} autoComplete={isBootstrap ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)}/></label><button type="button" className="absolute bottom-3 right-3" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={20}/> : <Eye size={20}/>}</button></div>
        {error && <p role="alert" className="text-sm text-critical">{error}</p>}
        <button disabled={busy} className="flex h-12 w-full items-center justify-center gap-2 rounded-md bg-primary font-medium text-primary-foreground disabled:opacity-50">{busy ? 'Signing in...' : isBootstrap ? 'Create administrator and sign in' : 'Sign in'}<ArrowRight size={16}/></button>
      </form>
      <button disabled={busy} className="mt-3 text-sm text-primary" onClick={() => {setIsBootstrap(!isBootstrap); setError(null);}}>{isBootstrap ? 'Back to sign-in' : 'First launch? Create administrator'}</button>
      {!isBootstrap && <div className="mt-6 space-y-3">
        <button type="button" disabled={busy} onClick={googleSignIn} className="flex h-12 w-full items-center justify-center gap-2 rounded-md border border-input bg-card text-sm font-medium hover:bg-accent disabled:opacity-50">
          <svg width="18" height="18" aria-hidden="true" viewBox="0 0 24 24"><path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>
          {googlePending ? 'Waiting for Google...' : 'Continue with Google'}
        </button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={busy} checked={linkGoogle} onChange={event => setLinkGoogle(event.target.checked)} />Link a Google account</label>
        {linkGoogle && <p className="text-xs text-muted-foreground">Enter your staff username and password above, then continue with Google.</p>}
      </div>}
      <p className="mt-8 border-t border-border pt-5 text-xs text-muted-foreground">Staff access is managed by your administrator.</p>
    </div></main><footer className="pb-6 text-center text-xs text-muted-foreground">PMS &middot; Clinical Patient Monitoring</footer>
  </div>;
}

function SignedIn({ session, onLogout }: { session: UserSession; onLogout: () => void }) {
  const [theme, setTheme] = useAppearance();
  const [workspace, choose] = useState<Workspace>();
  const [patient, setPatient] = useState<string>();
  const [admin, setAdmin] = useState(false);
  const appearance = <AppearanceButton theme={theme} setTheme={setTheme}/>;
  const onSwitch = () => { setPatient(undefined); choose(undefined); };
  const onAdmin = () => setAdmin(true);
  const openMonitor = hasWorkspace(session, 'monitoring') ? (id: string) => {
    setPatient(id);
    choose('monitoring');
  } : undefined;

  if (workspace === 'monitoring' && openMonitor) {
    return <MonitoringApp session={session} theme={theme} setTheme={setTheme} onLogout={onLogout} onSwitch={onSwitch} initialPatient={patient}/>;
  }
  return <>
    <div inert={admin}>
      {workspace === 'management' && hasWorkspace(session, workspace)
        ? <ManagementApp key={session.user_id} mode={theme} setMode={setTheme} session={session} appearance={appearance} onLogout={onLogout} onSwitch={onSwitch} onAdmin={onAdmin} openMonitor={openMonitor}/>
        : <WorkspaceSelector session={session} appearance={appearance} onChoose={choose} onLogout={onLogout} onAdmin={onAdmin}/>}
    </div>
    {admin && session.permissions.includes('administration:manage') &&
      <AdminPanel currentUserId={session.user_id} appearance={appearance} onClose={() => setAdmin(false)}/>}
  </>;
}

export function App() {
  const [session, setSession] = useState<UserSession | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    let active = true;
    invoke<UserSession | null>('get_current_user')
      .then(current => { if (active) setSession(current); })
      .catch(console.error)
      .finally(() => { if (active) setCheckingSession(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!session) return;
    const timer = window.setTimeout(() => setSession(null), Math.max(0, session.expires_at * 1000 - Date.now()));
    return () => window.clearTimeout(timer);
  }, [session]);

  if (checkingSession) return <div className="min-h-screen bg-surface-0" />;
  if (!session) return <AuthScreen onAuthenticated={setSession} />;
  const logout=() => {
    setSession(null);
    setCheckingSession(true);
    invoke('logout').catch(console.error).finally(() => setCheckingSession(false));
  };
  return <DepartmentDirectory key={session.session_id} logout={logout}>
    <SignedIn session={session} onLogout={logout}/>
  </DepartmentDirectory>;
}

export default App;
