import { useEffect, useState, type ReactNode } from "react";
import { Search, X } from "lucide-react";
import type { PatientSummary as Patient } from "../types";
import { getRiskLevel } from "../services/monitoringFormat";

export type DialogType = "search" | "alerts" | "audit" | "shortcuts" | "preferences" | "admin" | null;

interface AppDialogsProps {
  dialog: DialogType;
  patients: Patient[];
  onClose: () => void;
  onSelectPatient: (id: string) => void;
}

function DialogFrame({ title, subtitle, icon, children, onClose, wide = false }: { title: string; subtitle: string; icon: ReactNode; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-overlay p-4 " onMouseDown={onClose}>
      <section role="dialog" aria-modal="true" aria-label={title} onMouseDown={(event) => event.stopPropagation()} className={`flex max-h-[82vh] w-full flex-col overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-2xl ${wide ? "max-w-3xl" : "max-w-xl"}`}>
        <header className="flex items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent text-primary">{icon}</span>
            <div><h2 className="text-sm font-semibold">{title}</h2><p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p></div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label={`Close ${title}`}><X className="h-4 w-4" /></button>
        </header>
        {children}
      </section>
    </div>
  );
}

export function PatientSearch({ dialog, patients, onClose, onSelectPatient }: AppDialogsProps) {
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [dialog]);
  if (!dialog) return null;

  if (dialog === "search") {
    const normalized = query.toLowerCase().trim();
    const results = patients.filter((patient) => !normalized || [patient.name, patient.bed, patient.id, patient.admission_diagnosis].some((value) => value.toLowerCase().includes(normalized)));
    return (
      <DialogFrame title="Find a patient" subtitle="Search this unit by name, bed, MRN, or diagnosis" icon={<Search className="h-4 w-4" />} onClose={onClose}>
        <div className="border-b border-border p-4">
          <label className="relative block">
            <span className="sr-only">Search patients</span>
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Type a name, bed, or patient ID…" className="w-full rounded-lg border border-input bg-background py-3 pl-10 pr-4 text-sm outline-none placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-ring/20" />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {results.length ? results.map((patient) => {
            const score = patient.current_snapshot.news2.total;
            const risk = getRiskLevel(score);
            return <button key={patient.id} type="button" onClick={() => { onSelectPatient(patient.id); onClose(); }} className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors hover:bg-accent">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-subtle text-xs font-bold">{patient.bed}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-xs font-semibold">{patient.name} <span className="font-normal text-muted-foreground">· {patient.age}{patient.gender}</span></span><span className="mt-1 block truncate text-xs text-muted-foreground">{patient.id} · {patient.admission_diagnosis}</span></span>
              <span className={`rounded-full px-2 py-1 text-xs font-semibold ${risk === "high" ? "bg-critical-soft text-critical" : risk === "watch" ? "bg-warning-soft text-warning" : "bg-muted text-muted-foreground"}`}>NEWS2 {score}</span>
            </button>;
          }) : <p className="px-4 py-12 text-center text-xs text-muted-foreground">No matching patients in this unit.</p>}
        </div>
        <footer className="flex items-center justify-between border-t border-border bg-surface-subtle px-4 py-2.5 text-xs text-muted-foreground"><span>{results.length} patients</span><span><kbd className="rounded border border-border bg-card px-1.5 py-0.5">Esc</kbd> to close</span></footer>
      </DialogFrame>
    );
  }

  return null;
}
