import { useMemo } from "react";
import { Activity, CheckCircle2, ShieldAlert, ShieldCheck, Waves } from "lucide-react";
import type { PatientSummary as Patient } from "../types";
import { generateSyntheticPhysiology } from "../dsp/syntheticGenerator";
import { computePulseTransitTime, detectPpgPeaks, detectRPeaks } from "../dsp/peakDetectors";
import { evaluateEcgQuality, evaluateRhythm } from "../dsp/signalQuality";

interface BiosignalPanelProps {
  patient: Patient;
  simulationMinute: number;
}

function tracePath(data: number[], row: number, min: number, max: number) {
  const step = Math.max(1, Math.floor(data.length / 500));
  const points: string[] = [];
  for (let index = 0; index < data.length; index += step) {
    const value = data[index] ?? 0;
    const x = (index / Math.max(1, data.length - 1)) * 1000;
    const y = row * 90 + 52 - ((value - min) / (max - min || 1)) * 50;
    points.push(`${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return points.join(" ");
}

export function BiosignalPanel({ patient, simulationMinute }: BiosignalPanelProps) {
  const vitals = patient.current_snapshot.vitals;
  const unreliable = patient.current_snapshot.confidence === "UNRELIABLE";
  const fs = 250;
  const rawData = useMemo(() => generateSyntheticPhysiology(
    fs,
    10,
    vitals.heart_rate ?? 75,
    vitals.resp_rate ?? 16,
    vitals.systolic_bp ?? 120,
    vitals.diastolic_bp ?? 80,
    vitals.spo2 ?? 98,
    unreliable,
  ), [patient.id, simulationMinute, unreliable, vitals.heart_rate, vitals.resp_rate, vitals.systolic_bp, vitals.diastolic_bp, vitals.spo2]);

  const ecg = useMemo(() => detectRPeaks(rawData.channels.ecgLeadII, fs), [rawData]);
  const ppg = useMemo(() => detectPpgPeaks(rawData.channels.ppg, fs), [rawData]);
  const quality = useMemo(() => evaluateEcgQuality(rawData.channels.ecgLeadII, fs, ecg.indices, ecg.meanHr10s, ppg.meanPpgHr), [rawData, ecg, ppg]);
  const rhythm = useMemo(() => evaluateRhythm(quality.level, ecg.meanHr10s, ecg.rrIntervalsMs), [quality.level, ecg]);
  const ptt = useMemo(() => computePulseTransitTime(ecg.times, ppg.footTimes), [ecg.times, ppg.footTimes]);
  const rrMean = ecg.rrIntervalsMs.length ? Math.round(ecg.rrIntervalsMs.reduce((sum, value) => sum + value, 0) / ecg.rrIntervalsMs.length) : null;
  const traces = [
    { label: "ECG · Lead II", unit: "mV", data: rawData.channels.ecgLeadII, min: -0.5, max: 2, className: "stroke-signal-ecg" },
    { label: "Plethysmogram", unit: "PPG", data: rawData.channels.ppg, min: -0.2, max: 1.5, className: "stroke-signal-ppg" },
    { label: "Arterial pressure", unit: "mmHg", data: rawData.channels.abp ?? [], min: 40, max: 200, className: "stroke-signal-abp" },
    { label: "Respiration", unit: "Ohm", data: rawData.channels.respiration ?? [], min: -1.5, max: 1.5, className: "stroke-signal-resp" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Waves className="h-4 w-4 text-primary" />
          <h3 className="text-xs font-semibold">Time-aligned biosignals</h3>
        </div>
        <span className="rounded-full border border-warning/20 bg-warning-soft px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-warning">Synthetic replay</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: "ECG heart rate", value: quality.level === "UNRELIABLE" ? "—" : ecg.meanHr10s || "—", unit: "bpm" },
          { label: "PPG pulse rate", value: quality.level === "UNRELIABLE" ? "—" : ppg.meanPpgHr || "—", unit: "bpm" },
          { label: "Mean RR interval", value: rrMean ?? "—", unit: "ms" },
          { label: "Pulse transit", value: ptt.meanPttMs ?? "—", unit: "ms" },
        ].map((metric) => (
          <div key={metric.label} className="border-b border-border py-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{metric.label}</p>
            <p className="mt-1.5 text-lg font-semibold tabular-nums">{metric.value}<span className="ml-1 text-[11px] font-normal text-muted-foreground">{metric.unit}</span></p>
          </div>
        ))}
      </div>

      <div className="overflow-hidden rounded-lg border border-signal-border bg-signal">
        <div className="flex items-center justify-between border-b border-signal-border px-3 py-2 text-xs text-signal-muted">
          <span className="flex items-center gap-1.5"><Activity className="h-3.5 w-3.5 text-signal-ecg" /> 10 second window</span>
          <span>250 Hz · 25 mm/s</span>
        </div>
        <svg viewBox="0 0 1000 360" className="block h-[300px] w-full" role="img" aria-label={`Synthetic ECG, PPG, arterial pressure and respiration waveforms for ${patient.name}`}>
          {Array.from({ length: 11 }, (_, index) => <line key={`v-${index}`} x1={index * 100} y1="0" x2={index * 100} y2="360" className="stroke-signal-grid" strokeWidth="1" />)}
          {Array.from({ length: 5 }, (_, index) => <line key={`h-${index}`} x1="0" y1={index * 90} x2="1000" y2={index * 90} className="stroke-signal-grid" strokeWidth="1" />)}
          {traces.map((trace, row) => (
            <g key={trace.label}>
              <text x="12" y={row * 90 + 17} className="fill-signal-foreground text-[11px] font-medium">{trace.label}</text>
              <text x="988" y={row * 90 + 17} textAnchor="end" className="fill-signal-muted text-[11px]">{trace.unit}</text>
              <path d={tracePath(trace.data, row, trace.min, trace.max)} fill="none" className={trace.className} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </svg>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Signal quality</span>
            <span className={`flex items-center gap-1 text-xs font-semibold ${quality.level === "GOOD" ? "text-success" : quality.level === "ACCEPTABLE" ? "text-warning" : "text-critical"}`}>
              {quality.level === "GOOD" ? <ShieldCheck className="h-3.5 w-3.5" /> : <ShieldAlert className="h-3.5 w-3.5" />}{quality.level} · {(quality.sqiScore * 100).toFixed(0)}%
            </span>
          </div>
          {quality.failedChecks.length ? (
            <ul className="mt-2 space-y-1 text-xs leading-4 text-critical">{quality.failedChecks.slice(0, 3).map((check) => <li key={check}>• {check}</li>)}</ul>
          ) : (
            <p className="mt-2 flex items-start gap-1.5 text-xs leading-4 text-muted-foreground"><CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-success" />All quality checks passed in this window.</p>
          )}
        </div>
        <div className="border-t border-border pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Rhythm screening</p>
          <p className="mt-2 text-xs font-medium">{rhythm.explanation}</p>
          <p className="mt-1 text-xs leading-4 text-muted-foreground">{rhythm.status === "ASSESSABLE" ? `${rhythm.rateCategory.toLowerCase()} rate · ${rhythm.rrVariabilityPercent}% RR variability` : "Requires good signal quality and at least three valid RR intervals."}</p>
          <p className="mt-2 text-[11px] text-muted-foreground">Screening indicator, not a diagnosis.</p>
        </div>
      </div>
    </div>
  );
}
