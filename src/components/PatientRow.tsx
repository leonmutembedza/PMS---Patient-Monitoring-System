import React from 'react';
import { Check, CircleAlert, TrendingDown, TrendingUp } from 'lucide-react';
import { PatientSummary } from '../types';
import { Sparkline } from './Sparkline';

interface PatientRowProps {
  patient: PatientSummary;
  rank: number;
  isSelected: boolean;
  onSelect: () => void;
  onAcknowledgeAlert?: (alertId: string) => void;
  canAcknowledgeAlerts?: boolean;
  vitalHistory?: {
    hr: (number | null)[];
    sbp: (number | null)[];
    spo2: (number | null)[];
    rr: (number | null)[];
    temp: (number | null)[];
  };
  isOverviewMode?: boolean;
}

const riskStyles = {
  high: { edge: 'border-l-alarm-high', score: 'bg-alarm-high-surface text-alarm-high' },
  watch: { edge: 'border-l-alarm-medium', score: 'bg-alarm-medium-surface text-alarm-medium' },
  low: { edge: 'border-l-alarm-low', score: 'bg-alarm-low-surface text-alarm-low' },
  stable: { edge: 'border-l-transparent', score: 'bg-surface-2 text-text-primary' },
};

function Vital({ value, alert = false }: { value: string; alert?: boolean }) {
  return <span className={`whitespace-nowrap text-right text-sm font-semibold tabular-nums ${alert ? 'text-alarm-high' : 'text-text-primary'}`}>{value}</span>;
}

export const PatientRow: React.FC<PatientRowProps> = ({
  patient,
  isSelected,
  onSelect,
  onAcknowledgeAlert,
  canAcknowledgeAlerts = true,
  vitalHistory,
  isOverviewMode = false,
}) => {
  const snapshot = patient.current_snapshot;
  const vitals = snapshot.vitals;
  const score = snapshot.news2.total;
  const risk = score >= 7 ? 'high' : score >= 5 ? 'watch' : score > 0 ? 'low' : 'stable';
  const delta = score - patient.previous_score;
  const alert = patient.active_alerts.find((item) => !item.acknowledged) ?? patient.active_alerts[0];
  const confidenceWarning = snapshot.confidence !== 'HIGH';
  const primaryDriver = snapshot.contributing_factors[0]?.description ?? 'All observed parameters are within expected physiological ranges.';

  return (
    <tr
      id={'roster-' + patient.id}
      onClick={onSelect}
      tabIndex={0}
      onKeyDown={(event) => { if (event.key === 'Enter') onSelect(); }}
      aria-label={`Select ${patient.name}, bed ${patient.bed}, NEWS2 ${score}`}
      className={`group cursor-pointer border-b border-l-[3px] border-surface-border-subtle outline-none transition-colors last:border-b-0 focus-visible:relative focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus-ring ${riskStyles[risk].edge} ${isSelected ? 'bg-row-selected' : 'bg-surface-1 hover:bg-surface-2/70'}`}
    >
      <td className="w-20 px-5 py-4">
        <span className="font-mono text-sm font-medium tabular-nums text-text-secondary">{patient.bed}</span>
      </td>
      <td className="min-w-[210px] px-3 py-4">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-text-primary" title={primaryDriver}>{patient.name}</span>
          {confidenceWarning && <span title={snapshot.confidence === 'UNRELIABLE' ? 'Telemetry unreliable' : 'Some observations are stale or missing'}><CircleAlert className="h-3.5 w-3.5 shrink-0 text-alarm-medium" aria-label="Telemetry confidence reduced" /></span>}
        </div>
        <span className="mt-1 block truncate text-xs text-text-muted" title={`${patient.age}${patient.gender} · ${patient.admission_diagnosis}`}>
          {patient.age}{patient.gender} · {patient.admission_diagnosis}
        </span>
      </td>
      <td className="px-3 py-4">
        <div className="flex items-center justify-center gap-2">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-sm font-semibold tabular-nums ${riskStyles[risk].score}`} title={`NEWS2 ${score}`}>
            {score}
          </span>
          <span className="block min-w-10">
            <span className={`flex items-center text-xs font-semibold tabular-nums ${delta > 0 ? 'text-alarm-high' : delta < 0 ? 'text-alarm-low' : 'text-text-muted'}`}>
              {delta > 0 ? <TrendingUp className="mr-0.5 h-3 w-3" /> : delta < 0 ? <TrendingDown className="mr-0.5 h-3 w-3" /> : null}
              {delta > 0 ? `+${delta}` : delta}
            </span>
          </span>
        </div>
      </td>
      <td className="px-3 py-4 text-right">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Vital value={vitals.heart_rate === null ? '—' : String(Math.round(vitals.heart_rate))} alert={vitals.heart_rate !== null && (vitals.heart_rate >= 111 || vitals.heart_rate <= 40)} />
          {vitals.heart_rate !== null && !isOverviewMode && vitalHistory && <Sparkline data={vitalHistory.hr} color={risk === 'high' ? '#b42318' : '#087e8b'} />}
        </span>
      </td>
      <td className="px-3 py-4 text-right">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Vital value={vitals.systolic_bp === null || vitals.diastolic_bp === null ? '—' : `${Math.round(vitals.systolic_bp)}/${Math.round(vitals.diastolic_bp)}`} alert={vitals.systolic_bp !== null && vitals.systolic_bp <= 100} />
          {vitals.mean_arterial_pressure !== null && vitals.mean_arterial_pressure !== undefined && <span className="text-[10px] text-text-muted">({Math.round(vitals.mean_arterial_pressure)})</span>}
        </span>
      </td>
      <td className="px-3 py-4 text-right">
        <span className="inline-flex items-center justify-end gap-1.5">
          <Vital value={vitals.spo2 === null ? '—' : String(Math.round(vitals.spo2))} alert={vitals.spo2 !== null && vitals.spo2 <= 93} />
          {vitals.on_supplemental_o2 && <span className="rounded bg-alarm-low-surface px-1 py-0.5 text-[10px] font-bold text-alarm-low" title="Supplemental oxygen">O₂</span>}
        </span>
      </td>
      <td className="px-3 py-4 text-right">
        <Vital value={vitals.resp_rate === null ? '—' : String(Math.round(vitals.resp_rate))} alert={vitals.resp_rate !== null && (vitals.resp_rate >= 21 || vitals.resp_rate <= 8)} />
      </td>
      <td className="w-12 px-3 py-4 text-right">
        {alert && !alert.acknowledged ? (
          <button
            type="button"
            disabled={!canAcknowledgeAlerts}
            onClick={(event) => { event.stopPropagation(); onAcknowledgeAlert?.(alert.id); }}
            className="rounded-lg border border-surface-border bg-surface-1 p-2 text-text-muted shadow-xs transition-colors hover:border-alarm-low/40 hover:bg-alarm-low hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            title={canAcknowledgeAlerts ? `Acknowledge: ${alert.title}` : 'Requires alerts:acknowledge permission'}
            aria-label={`Acknowledge alert for ${patient.name}`}
          ><Check className="h-3.5 w-3.5" /></button>
        ) : null}
      </td>
    </tr>
  );
};
