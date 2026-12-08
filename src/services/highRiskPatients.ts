import type { DepartmentId, PatientSummary } from '../types';

export interface HighRiskPatient {
  patient: PatientSummary;
  alert: PatientSummary['active_alerts'][number] | undefined;
}

export function getHighRiskPatients(patients: PatientSummary[]): HighRiskPatient[] {
  return patients.flatMap(patient => {
    const criticalAlert = patient.active_alerts.find(alert => !alert.acknowledged && alert.severity === 'CRITICAL');
    const acknowledgedCriticalAlert = patient.active_alerts.find(alert => alert.acknowledged && alert.severity === 'CRITICAL');
    if (!criticalAlert && acknowledgedCriticalAlert) return [];
    if (patient.current_snapshot.news2.total < 7 && !criticalAlert) return [];
    return [{ patient, alert: criticalAlert ?? patient.active_alerts.find(alert => !alert.acknowledged) }];
  });
}

export function getPatientDepartment(patient: PatientSummary): DepartmentId {
  return (patient.department || 'ICU') as DepartmentId;
}
