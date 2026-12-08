import { useEffect, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  ChevronDown,
  Clock3,
  Download,
  FlaskConical,
  Maximize2,
  Minimize2,
  Pill,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PatientSummary as Patient, PatientCohortRecord } from "../types";
import { formatSimulationTime, getRiskLabel, getRiskLevel } from "../services/monitoringFormat";
import { BiosignalPanel } from "./BiosignalPanel";

interface PatientDetailProps {
  patient: Patient;
  cohort?: PatientCohortRecord;
  canAcknowledge: boolean;
  canExport: boolean;
  simulationMinute: number;
  auditTrail: Record<string, { role: string; time: string }>;
  onClose: () => void;
  onAcknowledge: (alertId: string) => void;
  onSnooze: (alertId: string, minutes: number) => void;
  onExport: () => void;
}

type DetailTab = "overview" | "scores" | "labs" | "signals";

export function PatientDetail({ patient, cohort, canAcknowledge, canExport, simulationMinute, auditTrail, onClose, onAcknowledge, onSnooze, onExport }: PatientDetailProps) {
  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setActiveTab("overview");
    setExpanded(false);
  }, [patient.id]);

  useEffect(() => {
    if (!expanded) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [expanded]);

  const snapshot = patient.current_snapshot;
  const vitals = snapshot.vitals;
  const score = snapshot.news2.total;
  const risk = getRiskLevel(score);
  const delta = score - patient.previous_score;
  const riskClass = risk === "high" ? "bg-critical-soft text-critical border-critical/20" : risk === "watch" ? "bg-warning-soft text-warning border-warning/20" : "bg-success-soft text-success border-success/20";
  const trajectory = (cohort?.baseline_trajectory ?? [])
    .filter(point => point.time_offset_min <= simulationMinute && point.time_offset_min >= simulationMinute - 480)
    .map(point => ({ time: formatSimulationTime(point.time_offset_min), score: point.news2.total }));
  const latestTrajectoryPoint = trajectory[trajectory.length - 1];
  const chartData = latestTrajectoryPoint?.time === formatSimulationTime(snapshot.time_offset_min)
    ? trajectory
    : [...trajectory, { time: formatSimulationTime(snapshot.time_offset_min), score: score }];
  const medications = (cohort?.medications ?? []).filter(event => event.time_offset_min <= simulationMinute);

  const vitalCards = [
    { label: "Heart rate", value: vitals.heart_rate === null ? "—" : Math.round(vitals.heart_rate), unit: "bpm", alert: vitals.heart_rate !== null && vitals.heart_rate >= 111 },
    { label: "Blood pressure", value: vitals.systolic_bp === null || vitals.diastolic_bp === null ? "—" : `${Math.round(vitals.systolic_bp)}/${Math.round(vitals.diastolic_bp)}`, unit: "mmHg", alert: vitals.systolic_bp !== null && vitals.systolic_bp <= 100 },
    { label: "SpO₂", value: vitals.spo2 === null ? "—" : Math.round(vitals.spo2), unit: "%", alert: vitals.spo2 !== null && vitals.spo2 <= 93 },
    { label: "Respiration", value: vitals.resp_rate === null ? "—" : Math.round(vitals.resp_rate), unit: "/min", alert: vitals.resp_rate !== null && vitals.resp_rate >= 21 },
    { label: "Temperature", value: vitals.temp_c === null ? "—" : vitals.temp_c.toFixed(1), unit: "°C", alert: vitals.temp_c !== null && vitals.temp_c >= 38.1 },
    { label: "MAP", value: vitals.mean_arterial_pressure === null ? "—" : Math.round(vitals.mean_arterial_pressure), unit: "mmHg", alert: vitals.mean_arterial_pressure !== null && vitals.mean_arterial_pressure < 65 },
  ];

  const scoreRows = [
    { label: "Respiration rate", value: vitals.resp_rate === null ? "Unavailable" : `${Math.round(vitals.resp_rate)} /min`, points: snapshot.news2.rr_score },
    { label: "SpO₂ · Scale 1", value: vitals.spo2 === null ? "Unavailable" : `${Math.round(vitals.spo2)}%`, points: snapshot.news2.spo2_score },
    { label: "Supplemental oxygen", value: vitals.on_supplemental_o2 ? "Yes" : "No · room air", points: snapshot.news2.o2_score },
    { label: "Systolic blood pressure", value: vitals.systolic_bp === null ? "Unavailable" : `${Math.round(vitals.systolic_bp)} mmHg`, points: snapshot.news2.sbp_score },
    { label: "Heart rate", value: vitals.heart_rate === null ? "Unavailable" : `${Math.round(vitals.heart_rate)} bpm`, points: snapshot.news2.hr_score },
    { label: "Consciousness", value: vitals.consciousness, points: snapshot.news2.consciousness_score },
    { label: "Temperature", value: vitals.temp_c === null ? "Unavailable" : `${vitals.temp_c.toFixed(1)} °C`, points: snapshot.news2.temp_score },
  ];

  return (
    <aside className={`${expanded ? "fixed inset-0 z-50 h-dvh w-screen shadow-2xl" : "fixed inset-y-0 right-0 z-40 h-full w-full shadow-2xl sm:w-[460px] 2xl:w-[440px]"} flex min-h-0 flex-col overflow-hidden border-l border-border bg-card`} aria-label={`Patient details for ${patient.name}`}>
      <header className="shrink-0 border-b border-border px-4 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground">{patient.bed}</span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-semibold tracking-normal">{patient.name}</h2>
                <span className="text-xs text-muted-foreground">{patient.age}{patient.gender}</span>
              </div>
              <p className="mt-1 truncate text-xs text-muted-foreground">{patient.id} · {patient.admission_diagnosis}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" disabled={!canExport} onClick={onExport} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground" title="Export patient summary" aria-label="Export patient summary"><Download className="h-4 w-4" /></button>
            <button type="button" onClick={() => setExpanded((value) => !value)} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground" title={expanded ? "Restore patient panel" : "Expand patient panel"} aria-label={expanded ? "Restore patient panel" : "Expand patient panel"}>{expanded ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}</button>
            <button type="button" onClick={onClose} className="rounded-lg p-2 text-muted-foreground hover:bg-accent hover:text-foreground" title="Close patient details" aria-label="Close patient details"><X className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`flex h-11 w-11 items-center justify-center rounded-lg border text-xl font-bold tabular-nums ${riskClass}`}>{score}</span>
            <div>
              <p className="text-xs font-semibold">{getRiskLabel(score)}</p>
              <p className={`mt-0.5 text-xs font-medium ${delta > 0 ? "text-critical" : delta < 0 ? "text-success" : "text-muted-foreground"}`}>{delta > 0 ? `↑ +${delta}` : delta < 0 ? `↓ ${delta}` : "→ No change"} in 30 min</p>
            </div>
          </div>
          <span className={`flex items-center gap-1.5 text-xs font-medium ${snapshot.confidence === "UNRELIABLE" ? "text-warning" : "text-muted-foreground"}`}>
            {snapshot.confidence === "UNRELIABLE" ? <ShieldAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5 text-success" />}
            {snapshot.confidence === "UNRELIABLE" ? "Signal issue" : `Updated ${snapshot.staleness_minutes}m ago`}
          </span>
        </div>
      </header>

      {patient.active_alerts.length > 0 && (
        <div className="shrink-0 space-y-2 border-b border-border bg-card p-4">
          {patient.active_alerts.map((alert) => {
            const audit = auditTrail[alert.id];
            return (
              <div key={alert.id} className={`border-l-2 px-3 py-3 ${alert.severity === "CRITICAL" ? "border-critical/20 bg-critical-soft" : "border-warning/20 bg-warning-soft"}`}>
                <div className="flex items-start gap-2.5">
                  {alert.severity === "CRITICAL" ? <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-critical" /> : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />}
                  <div className="min-w-0 flex-1">
                    <p className={`text-xs font-semibold ${alert.severity === "CRITICAL" ? "text-critical" : "text-warning"}`}>{alert.title}</p>
                    <p className="mt-1 text-xs leading-4 text-muted-foreground">{alert.explanation}</p>
                  </div>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 pl-[26px]">
                  {alert.acknowledged ? (
                    <span className="flex items-center gap-1 text-xs font-medium text-success"><Check className="h-3 w-3" />Acknowledged{audit ? ` · ${audit.time}` : ""}</span>
                  ) : (
                    <button type="button" disabled={!canAcknowledge} onClick={() => onAcknowledge(alert.id)} className="rounded-lg bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-xs ring-1 ring-border transition-colors hover:bg-accent">Acknowledge</button>
                  )}
                  <select disabled={!canAcknowledge} value="" onChange={(event) => { const minutes = Number(event.target.value); if (minutes) onSnooze(alert.id, minutes); }} className="rounded-lg border border-border bg-card px-2 py-1.5 text-xs text-muted-foreground outline-none" aria-label={`Snooze ${alert.title}`}>
                    <option value="" disabled>Snooze</option>
                    <option value="15">15 minutes</option>
                    <option value="30">30 minutes</option>
                    <option value="60">60 minutes</option>
                  </select>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="shrink-0 border-b border-border px-3">
        <div className={`flex ${expanded ? "mx-auto max-w-5xl" : ""}`} role="tablist" aria-label="Patient record sections">
          {([
            ["overview", "Overview"],
            ["scores", "NEWS2"],
            ["labs", "Labs & meds"],
            ["signals", "Signals"],
          ] as Array<[DetailTab, string]>).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={activeTab === id} onClick={() => setActiveTab(id)} className={`rounded-none border-b-2 px-3 py-3 text-xs font-medium transition-colors ${activeTab === id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{label}</button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className={expanded ? "mx-auto max-w-5xl" : ""}>
          {activeTab === "overview" && (
            <div className="space-y-4">
              <section>
                <div className="mb-2.5 flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-normal text-muted-foreground">Current observations</h3>
                  <span className="flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="h-3 w-3" />{formatSimulationTime(snapshot.time_offset_min)}</span>
                </div>
                <div className={`grid gap-2 ${expanded ? "grid-cols-3 md:grid-cols-6" : "grid-cols-3"}`}>
                  {vitalCards.map((vital) => (
                    <div key={vital.label} className="border-b border-border py-3">
                      <p className="truncate text-xs font-medium text-muted-foreground">{vital.label}</p>
                      <p className={`mt-2 text-xl font-semibold tabular-nums ${vital.alert ? "text-critical" : "text-foreground"}`}>{vital.value}<span className="ml-1 text-[11px] font-normal text-muted-foreground">{vital.unit}</span></p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="border-t border-border pt-4">
                <div className="mb-1 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold">Acuity trajectory</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">NEWS2 across the last 8 hours</p>
                  </div>
                  <span className="rounded-md bg-critical-soft px-2 py-1 text-xs font-medium text-critical">High risk ≥ 7</span>
                </div>
                <div className="h-40 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 14, right: 8, bottom: 0, left: -24 }}>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="time" tick={{ fill: "var(--muted-foreground)", fontSize: 9 }} axisLine={false} tickLine={false} interval={1} />
                      <YAxis domain={[0, 16]} tick={{ fill: "var(--muted-foreground)", fontSize: 9 }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: "var(--radius)", color: "var(--popover-foreground)", fontSize: 11 }} />
                      <ReferenceLine y={7} stroke="var(--critical)" strokeDasharray="4 4" />
                      <Line type="monotone" dataKey="score" name="NEWS2" isAnimationActive={false} connectNulls stroke="var(--primary)" strokeWidth={2.5} dot={{ fill: "var(--card)", stroke: "var(--primary)", strokeWidth: 2, r: 4 }} activeDot={{ r: 5 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </section>

              <div className={`grid gap-4 ${expanded ? "md:grid-cols-2" : ""}`}>
                <section className="border-t border-border pt-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold">Why the score changed</h3>
                    <span className="text-xs text-muted-foreground">SOFA est. {snapshot.sofa_est}</span>
                  </div>
                  <div className="mt-3 space-y-2.5">
                    {snapshot.contributing_factors.length ? snapshot.contributing_factors.map((factor) => (
                      <div key={factor.parameter} className="flex items-start gap-2.5">
                        <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${factor.impact === "HIGH" ? "bg-critical" : factor.impact === "MODERATE" ? "bg-warning" : "bg-info"}`} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-medium">{factor.parameter}</p>
                            {factor.points > 0 && <span className="text-xs font-semibold tabular-nums text-muted-foreground">+{factor.points}</span>}
                          </div>
                          <p className="mt-0.5 text-xs leading-4 text-muted-foreground">{factor.description}</p>
                        </div>
                      </div>
                    )) : <p className="text-xs leading-5 text-muted-foreground">All observed parameters are within expected physiological ranges.</p>}
                  </div>
                </section>

                <section className="border-l-2 border-primary bg-surface-subtle p-4">
                  <p className="text-xs font-semibold uppercase tracking-normal text-primary">Suggested response</p>
                  <p className="mt-2 text-xs font-semibold">{score >= 7 ? "Urgent clinical review" : score >= 5 ? "Prompt ward review" : "Continue routine care"}</p>
                  <p className="mt-1 text-xs leading-4 text-muted-foreground">{score >= 7 ? "Notify the responsible clinical team and maintain continuous bedside observation." : score >= 5 ? "Review the patient and increase observation frequency to at least hourly." : "Monitor according to the unit's standard observation schedule."}</p>
                  <button type="button" className="mt-3 flex items-center gap-1 text-xs font-semibold text-primary" onClick={() => setActiveTab("scores")}>Review score breakdown <ChevronDown className="h-3 w-3 -rotate-90" /></button>
                </section>
              </div>
            </div>
          )}

          {activeTab === "scores" && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-semibold">NEWS2 component breakdown</h3>
                <p className="mt-1 text-xs leading-4 text-muted-foreground">Transparent sub-scores using the Royal College of Physicians NEWS2 standard.</p>
              </div>
              <div className="overflow-hidden rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-subtle text-xs uppercase tracking-normal text-muted-foreground"><tr><th className="px-3 py-2.5 font-medium">Parameter</th><th className="px-3 py-2.5 text-right font-medium">Observation</th><th className="px-3 py-2.5 text-right font-medium">Points</th></tr></thead>
                  <tbody>{scoreRows.map((row) => <tr key={row.label} className="border-t border-border"><td className="px-3 py-3 text-muted-foreground">{row.label}</td><td className="px-3 py-3 text-right font-medium tabular-nums">{row.value}</td><td className={`px-3 py-3 text-right font-semibold tabular-nums ${row.points >= 3 ? "text-critical" : row.points > 0 ? "text-warning" : "text-muted-foreground"}`}>+{row.points}</td></tr>)}</tbody>
                  <tfoot><tr className="border-t border-border bg-surface-subtle font-semibold"><td className="px-3 py-3">Total NEWS2</td><td className="px-3 py-3 text-right text-muted-foreground">{getRiskLabel(score)}</td><td className={`px-3 py-3 text-right text-sm ${risk === "high" ? "text-critical" : risk === "watch" ? "text-warning" : "text-primary"}`}>{score}</td></tr></tfoot>
                </table>
              </div>
              <p className="rounded-lg bg-muted p-3 text-xs leading-4 text-muted-foreground">NEWS2 supports clinical assessment; it does not replace professional judgment. Follow local escalation policy.</p>
            </div>
          )}

          {activeTab === "labs" && (
            <div className="space-y-5">
              <section>
                <div className="mb-3 flex items-center gap-2"><FlaskConical className="h-4 w-4 text-primary" /><h3 className="text-xs font-semibold">Latest laboratory results</h3></div>
                <div className={`grid gap-2 ${expanded ? "grid-cols-4" : "grid-cols-2"}`}>
                  {[
                    { label: "Lactate", value: snapshot.labs.lactate?.toFixed(1), unit: "mmol/L", ref: "0.5–2.0", alert: (snapshot.labs.lactate ?? 0) >= 2.2 },
                    { label: "Creatinine", value: snapshot.labs.creatinine?.toFixed(1), unit: "mg/dL", ref: "0.6–1.2", alert: (snapshot.labs.creatinine ?? 0) >= 2 },
                    { label: "WBC", value: snapshot.labs.wbc?.toFixed(1), unit: "K/µL", ref: "4.0–11.0", alert: (snapshot.labs.wbc ?? 0) > 11 },
                    { label: "Platelets", value: snapshot.labs.platelets?.toFixed(0), unit: "K/µL", ref: "150–450", alert: (snapshot.labs.platelets ?? 200) <= 100 },
                  ].map((lab) => <div key={lab.label} className="rounded-lg border border-border bg-card p-4"><p className="text-xs text-muted-foreground">{lab.label}</p><p className={`mt-2 text-xl font-semibold tabular-nums ${lab.alert ? "text-critical" : ""}`}>{lab.value ?? "—"}<span className="ml-1 text-[11px] font-normal text-muted-foreground">{lab.unit}</span></p><p className="mt-1 text-xs text-muted-foreground">Reference {lab.ref}</p></div>)}
                </div>
              </section>
              <section>
                <div className="mb-3 flex items-center gap-2"><Pill className="h-4 w-4 text-primary" /><h3 className="text-xs font-semibold">Medication timeline</h3></div>
                {medications.length ? <div className="space-y-2">{medications.map((medication) => <div key={`${medication.name}-${formatSimulationTime(medication.time_offset_min)}`} className="flex items-center justify-between gap-3 rounded-lg border border-border p-3"><div><p className="text-xs font-semibold">{medication.name}</p><p className="mt-1 text-xs text-muted-foreground">{medication.category} · {medication.route}</p></div><div className="text-right"><p className="text-xs font-medium">{medication.dose}</p><p className="mt-1 text-xs text-muted-foreground">{formatSimulationTime(medication.time_offset_min)}</p></div></div>)}</div> : <p className="rounded-lg bg-muted p-4 text-center text-xs text-muted-foreground">No active infusions or recorded medication events.</p>}
              </section>
            </div>
          )}

          {activeTab === "signals" && <BiosignalPanel patient={patient} simulationMinute={simulationMinute} />}
        </div>
      </div>
    </aside>
  );
}
