import type { MedicationEvent, PatientCohortRecord, PatientSummary } from '../types';

/** Clinical context sent to the configured AI provider; excludes direct identifiers and demographics. */
export interface PatientInsightInput {
  clinicalContext: {
    department: string;
    admissionDiagnosis: string;
    currentSnapshot: PatientSummary['current_snapshot'];
    previousScore: number;
    trendDirection: PatientSummary['trend_direction'];
    activeAlerts: {
      severity: string;
      title: string;
      explanation: string;
      timestampMin: number;
      acknowledged: boolean;
      snoozedUntilMin: number | null;
    }[];
    trajectory: PatientCohortRecord['baseline_trajectory'];
    medications: MedicationEvent[];
  };
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
}

export function buildPatientInsightInput(
  patient: PatientSummary,
  cohort: PatientCohortRecord | undefined,
  question: string,
  history: PatientInsightInput['history'],
): PatientInsightInput {
  return {
    clinicalContext: {
      department: patient.department ?? 'UNKNOWN',
      admissionDiagnosis: patient.admission_diagnosis,
      currentSnapshot: patient.current_snapshot,
      previousScore: patient.previous_score,
      trendDirection: patient.trend_direction,
      activeAlerts: patient.active_alerts.map(({ severity, title, explanation, timestamp_min, acknowledged, snoozed_until_min }) => ({
        severity,
        title,
        explanation,
        timestampMin: timestamp_min,
        acknowledged,
        snoozedUntilMin: snoozed_until_min,
      })),
      trajectory: cohort?.baseline_trajectory ?? [],
      medications: cohort?.medications ?? [],
    },
    question,
    history: history.slice(-10),
  };
}
