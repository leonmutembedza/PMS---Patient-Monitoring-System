import type { ComponentType } from "react";
import {
  Activity,
  Brain,
  Building2,
  ChevronLeft,
  ChevronRight,
  HeartPulse,
  Hospital,
  Scissors,
  Siren,
  Stethoscope,
  Wifi,
} from "lucide-react";
import type { DepartmentId, PatientSummary as Patient } from "../types";
import { getRiskLevel } from "../services/monitoringFormat";

export const DEPARTMENTS: {id: DepartmentId; name: string; shortName: string; description: string; icon: ComponentType<{className?: string}>}[] = [
  { id: "ICU", name: "Intensive Care Unit", shortName: "ICU", description: "Continuous high-acuity telemetry", icon: Activity },
  { id: "ED", name: "Emergency Department", shortName: "ED", description: "Acute triage and stabilization", icon: Siren },
  { id: "WARD", name: "General Medical Ward", shortName: "Ward", description: "Periodic inpatient observations", icon: Stethoscope },
  { id: "SURG", name: "Surgical Inpatient Ward", shortName: "Surgical", description: "Post-surgical monitoring", icon: Scissors },
  { id: "CARD", name: "Cardiovascular Care Unit", shortName: "Cardiology", description: "Hemodynamic and rhythm surveillance", icon: HeartPulse },
  { id: "NEURO", name: "Neurological Care Unit", shortName: "Neurology", description: "Consciousness and stroke protocol", icon: Brain },
  { id: "OTHER", name: "Other Hospital Units", shortName: "Other", description: "Specialty and auxiliary units", icon: Building2 },
];

const icons: Record<DepartmentId, ComponentType<{ className?: string }>> = {
  ICU: Activity,
  ED: Siren,
  WARD: Stethoscope,
  SURG: Scissors,
  CARD: HeartPulse,
  NEURO: Brain,
  OTHER: Building2,
};

interface DepartmentSidebarProps {
  departments: typeof DEPARTMENTS;
  patients: Patient[];
  selected: DepartmentId;
  onSelect: (department: DepartmentId) => void;
  collapsed: boolean;
  onToggle: () => void;
}

export function Sidebar({ departments, patients, selected, onSelect, collapsed, onToggle }: DepartmentSidebarProps) {
  return (
    <aside className={`hidden shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 lg:flex ${collapsed ? "w-[68px]" : "w-[184px]"}`}>
      <div className={`flex h-14 shrink-0 items-center border-b border-sidebar-border ${collapsed ? "justify-center px-2" : "justify-between px-4"}`}>
        {!collapsed && <span className="text-xs font-semibold uppercase tracking-normal text-sidebar-muted">Departments</span>}
        <button
          type="button"
          onClick={onToggle}
          className="rounded-md p-1.5 text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
          aria-label={collapsed ? "Expand department navigation" : "Collapse department navigation"}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
        </button>
      </div>

      <nav className="flex-1 space-y-1.5 overflow-y-auto px-3 py-4" aria-label="Hospital departments">
        {departments.map((department) => {
          const departmentPatients = patients.filter((patient) => (patient.department || "ICU") === department.id);
          const critical = departmentPatients.filter((patient) => getRiskLevel(patient.current_snapshot.news2.total) === "high").length;
          const Icon = icons[department.id] ?? department.icon;
          const active = selected === department.id;
          return (
            <button
              key={department.id}
              type="button"
              onClick={() => onSelect(department.id)}
              title={collapsed ? `${department.name}${departmentPatients.length ? ` · ${departmentPatients.length} patients` : " · No active feed"}` : undefined}
              className={`group flex w-full items-center rounded-lg border text-left transition-colors ${
                active
                  ? "border-transparent bg-sidebar-accent text-sidebar-accent-foreground"
                  : "border-transparent text-sidebar-muted hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
              } ${collapsed ? "justify-center px-2 py-3" : "gap-2.5 px-2.5 py-3"}`}
              aria-current={active ? "page" : undefined}
            >
              <span className="relative shrink-0">
                <Icon className={`h-[18px] w-[18px] ${active ? "text-sidebar-primary" : ""}`} />
                {collapsed && critical > 0 && <span className="absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full bg-critical ring-2 ring-sidebar" />}
              </span>
              {!collapsed && (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{department.shortName}</span>
                    <span className="mt-1 block text-[11px] text-sidebar-muted">
                      {departmentPatients.length ? `${departmentPatients.length} active patients` : "Not connected"}
                    </span>
                  </span>
                  {critical > 0 ? (
                    <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-critical px-1.5 text-xs font-bold text-critical-foreground">{critical}</span>
                  ) : departmentPatients.length > 0 ? (
                    <span className="text-xs tabular-nums text-sidebar-muted">{departmentPatients.length}</span>
                  ) : null}
                </>
              )}
            </button>
          );
        })}
      </nav>

      <div className={`border-t border-sidebar-border py-4 ${collapsed ? "px-2 text-center" : "px-4"}`}>
        <div className={`flex items-center ${collapsed ? "justify-center" : "gap-2"}`} title="Simulation environment">
          <Wifi className="h-3.5 w-3.5 text-sidebar-muted" />
          {!collapsed && <span className="text-xs text-sidebar-muted">Simulation mode</span>}
        </div>
        {!collapsed && (
          <div className="mt-3 flex items-center gap-2 py-2.5">
            <Hospital className="h-4 w-4 shrink-0 text-sidebar-primary" />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium">Central Hospital</p>
              <p className="text-xs text-sidebar-muted">Clinical network 01</p>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
