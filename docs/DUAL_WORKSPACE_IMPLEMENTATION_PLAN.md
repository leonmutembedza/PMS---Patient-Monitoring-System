# PMS dual workspace implementation plan

**Status** — Historical proposal. All seven phases were approved for a synthetic demo. See the [README](../README.md) for implemented scope and limits.
**Prepared** — 17 December 2026
**Scope** — Patient Monitoring System and Patient Management System

## 1. Decision requested

Approve **Phase 1 only** to introduce a workspace selector after login, preserve the current monitoring dashboard and give management its own navigation and dashboard preview. Review the working experience before authorizing registration, storage or other operational workflows.

The most important decision before Phase 2 is whether several workstations must share appointments, queues and beds from day one. That choice determines where records and transactions live.

- [Workspace experience](#2-workspace-experience)
- [ClinicX research and priorities](#3-clinicx-research-and-priorities)
- [Management workflows](#4-management-workflows)
- [Architecture](#5-architecture)
- [Data and persistence](#6-data-and-persistence)
- [Permissions and safety](#7-permissions-and-safety)
- [Delivery plan and estimates](#8-delivery-plan-and-estimates)
- [Verification and release](#9-verification-and-release)
- [Approval checklist](#10-approval-checklist)

## 2. Workspace experience

Retain PMS as the application brand. After successful login or restoration of a valid session, show two equally prominent tiles. Use the full names to avoid ambiguity between the two systems.

| Patient Monitoring System | Patient Management System |
| --- | --- |
| Blue accent and waveform icon | Teal accent and patient record icon |
| Review vital signs, clinical alerts, trends and biosignals. | Manage patient records, appointments, visits and clinic operations. |
| **Open monitoring →** | **Open management →** |

Keep the existing appearance controls, user menu and sign-out action. Support keyboard navigation, visible focus, light and dark themes, and a stacked layout at narrow widths. Show a short access explanation on disabled tiles. If neither workspace is available, offer a clear route to switch accounts or sign out.

```mermaid
flowchart TD
    Start[Launch PMS] --> Check{Valid session?}
    Check -->|No| Login[Sign in]
    Login -->|Success| Choose[Choose a workspace]
    Check -->|Yes| Choose
    Choose -->|Authorized| Monitor[Patient Monitoring System]
    Choose -->|Authorized| Manage[Patient Management System]
    Monitor -->|Switch workspace| Choose
    Manage -->|Switch workspace| Choose
    Monitor --> Logout[Sign out and clear session]
    Manage --> Logout
    Choose --> Logout
    Logout --> Login
```

Place **Switch workspace** in both headers. Keep the authenticated session and theme when switching. Confirm before discarding unsaved edits. On logout, clear patient selections, cached records, drafts, subscriptions and chat state. A subsequent user must never inherit the previous user's screen.

### Monitoring while management is open

The Rust simulation advances independently of the React screen. For the demo, preserve playback across switches and refresh the ward state on re-entry. Unsubscribe the monitoring screen on exit. Explicitly show whether alerts are being displayed while outside monitoring. Do not promise background alert delivery. Require a separate decision on alert responsibility and delivery before operational use.

## 3. ClinicX research and priorities

[ClinicX's public product overview](https://clinicxapp.com/) describes six functional areas and role-specific tools. The research covers public descriptions only. The authenticated interface, internal data model and implementation were not inspected. The priorities and design below are PMS proposals.

| Publicly described capability | PMS adaptation | Target |
| --- | --- | --- |
| Patient management | Registration, history, insurance and files | Phases 2 and 4 |
| Visits and scheduling | Calendar, check-in, queues, consultations and payments | Phases 3, 4 and 6 |
| Inventory | Medicines, supplies, batches, stock levels and expiry alerts | Phase 5 |
| Staff management | Assignments, staff directory, attendance and active sessions | Phases 1 and 7 |
| Financial reporting | Revenue, expenses, balances and service breakdowns | Phase 6 |
| Device lending | Assignments, returns and equipment history | Phase 5 |
| Role-specific access and audit logs | Extend existing roles, department scope and audit coverage | Every phase |
| Multilingual and responsive interface | Responsive layouts from Phase 1, translations and right-to-left layouts later | Future localization review |

PMS-specific extensions include admissions, transfers, discharge, ward occupancy, clinical notes, handover, laboratory workflows, medication administration and links to monitoring. Future interoperability work should follow the [security and interoperability plan](SECURITY_INTEROP_PLAN.md).

## 4. Management workflows

### Dashboard and navigation

Use a persistent sidebar, a permission-filtered global search, a contextual page header and a primary action such as **New patient**. Phase 1 shows clearly labeled synthetic preview data and identifies unfinished modules. Enable actions as their workflows become available.

| Sidebar group | Destinations |
| --- | --- |
| Overview | Dashboard |
| Patient care | Patients, appointments, waiting room, encounters, admissions, beds and wards |
| Clinical | Prescriptions, laboratory, documents |
| Operations | Inventory, equipment, staff |
| Finance | Billing, expenses, reports |
| Account | Settings, administration, switch workspace, sign out |

Prioritize today's appointments, queue and new registrations for reception. Show active consultations, pending results, admissions and occupancy to authorized care teams. Provide low-stock alerts to inventory staff and financial totals to authorized finance users. Each live widget opens its corresponding filtered list. Distinguish zero results from stale, unavailable, loading and failed requests.

### Patient registry and chart

1. Search by medical record number, name or contact details before registration.
2. Review possible duplicate matches without automatically merging records.
3. Capture demographics, contacts, emergency contact, insurance coverage, department and care team. Assign a stable internal ID and a separate display record number.
4. Open a patient profile with overview, timeline, visits, medications, labs, documents and billing tabs according to permissions.
5. Offer booking, starting a visit, admission and linked monitoring when eligible. Preserve history when editing or archiving a record.

The chart should distinguish allergies, diagnoses, medical and surgical history, medications and clinical notes. Record document type, author, source and timestamp for referrals, consent forms and reports. Approve secure attachment storage and retrieval before accepting files.

### Scheduling and waiting room

Support day, week and month views, provider availability, department filters, booking, rescheduling, cancellation, walk-ins and no-shows. Validate conflicts when saving. Preserve the history of changed appointments. Defer recurring bookings and outbound reminders until the core workflow is stable.

```mermaid
flowchart LR
    Scheduled --> Confirmed
    Scheduled --> Cancelled
    Confirmed --> Cancelled
    Confirmed --> NoShow[No show]
    Confirmed --> CheckedIn[Checked in]
    WalkIn[Walk-in] --> CheckedIn
    CheckedIn --> Waiting
    Waiting --> Called
    Called --> Waiting
    Called --> Consultation[In consultation]
    Consultation --> Completed
```

The diagram spans booking, queue and encounter records. Each has its own lifecycle. Check-in creates a queue entry once, even after a retry. Show queue number, department, waiting time and status. Support calling, returning to the queue, marking unavailable and authorized transfers. Require a reason for manual priority changes. Automated triage is outside this plan.

### Encounters, admissions and beds

Record presenting complaint, history, examination, observations, diagnoses, investigations, medication orders, notes and follow-up. Support draft, signed and amended documentation. Preserve original signed content and record amendment authorship.

Admit a patient to an encounter, assign a ward and bed, transfer between authorized locations and discharge with a summary. Track available, reserved, occupied, cleaning and out-of-service beds. Transfer must release the old assignment and acquire the new one in one transaction. If the destination is unavailable, the original assignment remains intact.

### Pharmacy, laboratory and equipment

- **Pharmacy** — Maintain generic and brand names, strengths, forms, suppliers, batches, expiry dates and reorder thresholds. Record receipts, dispensing, returns, damage, expiry and adjustments as traceable stock movements. Distinguish ordering, dispensing and administration.
- **Laboratory** — Track requests, sample collection, pending results, verification, reports and amendments. Preserve source, units, reference ranges, collection time, result time and missingness. Link historical trends to the originating encounter.
- **Equipment** — Track asset and serial numbers, condition, availability, maintenance, loans, due dates, overdue items, returns and assignment history.

### Billing and reporting

Support service prices, consultation fees, tests, medications, bed charges, itemized invoices, receipts, partial payments, balances, insurance claim status, refunds and adjustments. Record payments internally first. External payment processing requires a separate integration decision.

Report daily and monthly revenue, outstanding amounts, expenses and inventory expenditure by authorized department and service. Define how refunds and partial payments affect each report. Audit exports and restrict them to approved fields.

### Staff administration

Extend the existing administrator tools with staff profiles, department assignments, roles, account suspension, session review and activity history. Add shifts and attendance after core access controls are tested. Keep account administration separate from access to patient charts and financial records.

## 5. Architecture

Use a **modular monolith** within the existing Tauri 2 desktop application. React 19 and TypeScript own presentation and interaction state. Rust owns authorization, domain rules, transactions and data access. Both workspaces share a session and may share patient identity through explicit, authorized links.

```mermaid
flowchart TB
    Shell[Application shell and session] --> Selector[Workspace selector]
    Selector --> Monitoring[Monitoring workspace]
    Selector --> Management[Management workspace]
    Monitoring --> IPC[Typed Tauri commands]
    Management --> IPC
    IPC --> Access[Authorization and audit]
    Access --> Simulation[Monitoring and simulation]
    Access --> Operations[Registration, scheduling and operations]
    Access --> Identity[Patient identity and encounters]
    Simulation --> Synthetic[Synthetic cohort adapter]
    Operations --> Repos[Management repository interfaces]
    Identity --> Repos
    Repos --> Fixtures[Synthetic fixtures]
    Repos --> Local[Proposed local SQLite adapter]
    Repos --> Server[Future central server adapter]
```

### Current code and migration

The Graphify snapshot at `8fde481e` was checked against the application source. Recheck the current branch before implementation.

| Starting point | Proposed change |
| --- | --- |
| [App.tsx](../src/App.tsx) opens MonitoringApp immediately after authentication | Introduce the selector between session resolution and workspace mounting. Keep existing sign-in paths. |
| MonitoringApp loads ward state and listens for simulation updates | Scope listeners and keyboard shortcuts to the mounted workspace. Ignore late responses after session changes. |
| [lib.rs](../src-tauri/src/lib.rs) emits department-filtered simulation updates | Check monitoring permission before sending data. Verify the event recipient as well as command access. |
| [auth.rs](../src-tauri/src/auth.rs) manages roles and departments | Add explicit workspace and action grants. Test migration of existing accounts. |
| [engine.rs](../src-tauri/src/engine.rs) runs simulation playback | Keep simulation time independent of operational appointment and encounter time. |
| [repository.rs](../src-tauri/src/repository.rs) loads a synthetic cohort | Retain the demo adapter. Introduce separate management repositories and an explicit link to monitored encounters. |
| [models.rs](../src-tauri/src/models.rs) includes PatientCohortRecord | Introduce patient and encounter identities separately. Preserve WardSimulationState as a monitoring view model. |
| [ai_insights.rs](../src-tauri/src/ai_insights.rs) supports monitoring insights | Exclude management records from provider requests. Review any future integration separately. |

### Proposed module layout

```text
src/
  App.tsx
  app/                      Session, selector, switcher, appearance
  workspaces/
    monitoring/             Existing dashboard and monitoring interactions
    management/             Layout, dashboard and workflow modules
  shared/                   Accessible controls, types and permission helpers
  dsp/                      Existing signal processing

src-tauri/src/
  lib.rs                    Application startup and command registration
  auth/                     Session, roles and department scope
  audit/                    Activity history
  domain/                   Patient, encounter and related value types
  monitoring/               Simulation, clinical estimates and alerts
  management/               Registration, scheduling and operations
  repositories/             Interfaces and approved adapters
  commands/                 Typed workspace commands
```

This is a target layout. Move existing files incrementally when a workflow needs the change. Phase 1 should avoid a wholesale reorganization of working monitoring code.

### Command interfaces

Expose operations such as register patient, book appointment, check in, transfer bed and discharge through narrow typed commands. Resolve the actor and department grants from the active session in Rust. Validate the requested record and state transition, perform related writes atomically and record the outcome. Return distinguishable errors for invalid input, access denial, missing records, conflicts and unavailable storage. Avoid exposing restricted record details in error messages.

## 6. Data and persistence

Follow the existing [domain model proposal](DOMAIN_MODEL.md). Use opaque internal IDs, explicit record statuses and UTC event timestamps. Retain the scheduling time zone and source timestamps. Keep synthetic provenance, uncertainty and missing measurements visible.

```mermaid
erDiagram
    PATIENT ||--o{ APPOINTMENT : books
    PATIENT ||--o{ ENCOUNTER : has
    PATIENT ||--o{ INSURANCE : holds
    PATIENT ||--o{ DOCUMENT : owns
    APPOINTMENT o|--o| ENCOUNTER : initiates
    PATIENT ||--o{ QUEUE_ENTRY : joins
    APPOINTMENT o|--o{ QUEUE_ENTRY : generates
    STAFF ||--o{ APPOINTMENT : handles
    STAFF ||--o{ CARE_TEAM_ASSIGNMENT : receives
    ENCOUNTER ||--o{ CARE_TEAM_ASSIGNMENT : includes
    ENCOUNTER ||--o{ CLINICAL_NOTE : contains
    ENCOUNTER ||--o{ OBSERVATION : records
    ENCOUNTER ||--o{ LAB_RESULT : produces
    ENCOUNTER ||--o{ MEDICATION_ORDER : includes
    MEDICATION_ORDER ||--o{ MEDICATION_ADMINISTRATION : records
    ENCOUNTER ||--o{ BED_ASSIGNMENT : requires
    DEPARTMENT ||--o{ WARD : contains
    WARD ||--o{ BED : contains
    BED ||--o{ BED_ASSIGNMENT : tracks
    PATIENT ||--o{ INVOICE : receives
    INVOICE ||--o{ INVOICE_ITEM : contains
    INVOICE ||--o{ PAYMENT : receives
    INVENTORY_ITEM ||--o{ STOCK_BATCH : contains
    STOCK_BATCH ||--o{ STOCK_TRANSACTION : records
    PATIENT ||--o{ EQUIPMENT_LOAN : receives
    EQUIPMENT ||--o{ EQUIPMENT_LOAN : tracks
```

### Storage decision before Phase 2

| Consideration | Local SQLite | Central application server with PostgreSQL |
| --- | --- | --- |
| Suitable first deployment | Single-device demonstration | Concurrent staff on multiple workstations |
| Offline access | Local records available | Requires an explicit offline and reconciliation policy |
| Queue and bed coordination | Within one installation | Shared transactions across clients |
| Operational work | Local migrations, backup and restore | Server operations, network availability, migrations and recovery |

Begin with synthetic fixtures behind repository interfaces. Implement patient persistence only after explicit approval of the domain model and storage choice. Prefer SQLite for a single-device demo. If shared operation is required immediately, design central authorization and transactions before implementing persistent workflows. Keep existing authentication storage in place during Phase 1.

### Cross-workspace patient journey

1. Reception registers a patient or locates an existing record.
2. Check-in creates a queue entry. The consultation starts an encounter.
3. An authorized clinician admits the patient and assigns a bed when needed.
4. An explicit link associates the encounter with an authorized monitoring source. Recheck access in the destination workspace.
5. A transfer updates location and access scope. Discharge ends the active association while retaining permitted history.

**Registration and admission must never generate observations, laboratory values or risk scores.** Without a valid source, show “No monitoring data available.” Keep synthetic playback isolated from operational records. Never match a patient to a monitor by name or bed alone.

## 7. Permissions and safety

Proposed starting matrix for stakeholder review. Existing roles include administrator, clinician, nurse and doctor. Introduce new roles only with the corresponding workflows. A dash means no default access.

| Role | Monitoring | Patient and visit access | Operations | Finance |
| --- | --- | --- | --- | --- |
| Administrator | Explicit grant | Explicit clinical grant | Accounts, roles, departments, audit | Explicit grant |
| Doctor | Assigned scope | Chart, encounters, orders, schedule | Admissions and transfers as granted | — |
| Nurse | Assigned scope | Assigned care tasks and observations | Ward tasks and authorized stock use | — |
| Clinician | Assigned scope | Assigned clinical actions | As granted | — |
| Receptionist | — | Demographics, scheduling, check-in | Waiting room | Payment entry if granted |
| Pharmacist | — | Medication-related information | Pharmacy and stock | — |
| Laboratory technician | — | Assigned orders and results | Laboratory workflow | — |
| Accountant | — | Billing identifiers only | Financial reports | Billing and adjustments |
| Unit coordinator | Assigned scope | Census and scheduling | Beds, transfers and queues | — |

- Apply workspace, department, record and action checks in Rust, including event delivery, searches, reports and exports. UI visibility alone cannot authorize an operation.
- Define how a patient without a department is registered and found before enabling registration. Prevent duplicate warnings from revealing restricted records.
- Record sensitive reads, writes, permission changes and exports in append-only audit history. Minimize sensitive content in logs.
- Review existing role migration before release. Preserve authorized monitoring access without silently granting new management privileges.
- Use synthetic fixtures only. Keep AI provider access separate from management permissions. Retain demo notices for NEWS2, SOFA and related alerts.
- Review [clinical safety](CLINICAL_SAFETY_REVIEW.md), backup, recovery, encryption, retention and applicable privacy obligations before considering operational use.

## 8. Delivery plan and estimates

Estimates assume one experienced full-stack engineer, a local demonstration release and incremental reuse of the current application. They exclude formal clinical validation and central server deployment. Release numbers are proposals.

| Phase | Release | Deliverable | Engineering days |
| --- | --- | --- | ---: |
| 1 | v0.2.0 | Application shell and workspace selector | 2–4 |
| 2 | v0.3.0 | Dashboard and patient registry | 7–12 |
| 3 | v0.4.0 | Scheduling and waiting room | 6–10 |
| 4 | v0.5.0 | Encounters, admissions and monitoring links | 12–20 |
| 5 | v0.6.0 | Pharmacy, laboratory and equipment | 12–20 |
| 6 | v0.7.0 | Billing and reporting | 8–15 |
| 7 | v0.8.0 | Operational hardening | 10–20 |
| **Total** | | **Demonstration release** | **57–101** |

The first reception workflow spans Phases 1–3, approximately **15–26 engineering days**. A v1.0 release requires separately agreed readiness criteria.

### Phase 1 — Application shell

Extract the monitoring entry point, add the shared shell, selector and switcher, and build the management sidebar and synthetic dashboard preview. Add workspace grants and review event delivery. Keep authentication, themes and existing monitoring interactions intact.

**Acceptance** — Test password login, Google login and session restoration. Confirm both tiles appear, restricted actions fail in Rust, switching requires no new login, repeated switches do not duplicate subscriptions and logout clears state. Verify management-only accounts receive no ward events. Review both themes and keyboard navigation before continuing.

### Phase 2 — Registry and dashboard

Implement approved patient and encounter types, scoped search, registration, duplicate review, edits, profile history and dashboard counts. Use fixtures until the storage decision is approved.

**Acceptance** — Register, find, edit and review a synthetic patient. Check duplicate handling and department isolation. If persistence is approved, verify restart, migration and restoration.

### Phase 3 — Scheduling and queues

Implement availability, booking, rescheduling, cancellation, walk-ins, check-in and queue actions.

**Acceptance** — Complete registration through consultation. Test concurrent bookings, repeated check-in, time-zone changes, no-shows and transfers without losing history.

### Phase 4 — Encounters and hospital operations

Add consultation records, signed notes, amendments, care teams, documents, admissions, transfers, discharge and monitored encounter links.

**Acceptance** — Admit, transfer and discharge a synthetic patient. Verify that only one active occupancy is allowed per bed, failed transfers preserve the original assignment, and missing monitoring data stays visibly unavailable.

### Phase 5 — Clinical support

Implement medication orders, dispensing, administration, batch inventory, laboratory workflows and equipment lending.

**Acceptance** — Trace a medication from order through administration. Reject ordinary dispensing that would make stock negative. Test expiry handling, result amendments, missing units, equipment returns and duplicate loans.

### Phase 6 — Finance

Implement service pricing, invoices, partial payments, refunds, insurance tracking, expenses, reports and controlled exports. Use integer minor units with currency metadata or an approved decimal representation.

**Acceptance** — Reconcile an invoice, payments, refund and report totals. Verify retries cannot duplicate payments and restricted users cannot export financial data.

### Phase 7 — Operational hardening

Complete staff workflows, session management and audit review. Exercise backup and restore, migration rollback, performance, accessibility, Windows and Linux packaging, and failure recovery.

**Acceptance** — Demonstrate recovery against representative synthetic data, document outstanding risks, validate permissions across roles and record the results of the release review. Clinical deployment requires a separate approval.

## 9. Verification and release

- Add Rust tests for every new domain rule and invalid transition. Test repository behavior against fixtures and each approved storage adapter.
- Verify typed command payloads, serialization, authorization failures and event filtering. Include direct command calls bypassing UI controls.
- Extend frontend tests for loading, empty, stale, unavailable and error states. Exercise keyboard-only navigation, focus restoration and narrow layouts.
- Keep existing monitoring, DSP, simulation playback, alert acknowledgement and snooze regression tests passing.
- Validate clean installation, frontend build and Rust tests on Windows and Linux. Smoke-test supported platform bundles before release.
- Deliver each milestone as a reviewable change. Keep a monitoring-only fallback for the shell rollout. Rehearse database recovery before deploying migrations and preserve records if a workspace is disabled.

## 10. Approval checklist

- [ ] Approve Phase 1 only, with the two full workspace names, selector after every login and header switcher.
- [ ] Approve the existing monitoring design and a separate sidebar-based management preview with synthetic data.
- [ ] Review role grants, administrator access and alert visibility when switching workspaces.
- [ ] Before Phase 2, choose single-device or shared multi-workstation deployment and approve the domain model and storage approach.
- [ ] Confirm the first management milestone covers registration, scheduling and waiting room workflows.
- [ ] Review later clinical, inventory and finance priorities at their respective checkpoints.

Approval of the selector does not authorize patient persistence, external AI access to management records, real patient data, payment processing or deployment for clinical use.
