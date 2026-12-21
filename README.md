# PMS — Patient Monitoring and Patient Management

After sign-in, choose a workspace. Both share the same light, dark and Liquid Glass appearance settings. Use **Switch workspace** to return to the selector. Monitoring simulation continues independently. Alerts are visible only inside monitoring.

## Settings

In management, open **Settings** for personal appearance, layout and calendar preferences. Customizations save per user on this device. Display mode is shared with monitoring. **Reset all styles** restores the default layout, colors, month view and light mode.

Administrators can open **Settings → Administration** from management or use the workspace selector or monitoring account menu.

- **Governance** manages staff accounts, roles, department assignments and audit history. Shift scheduling is under **Staff → Staff & shifts** in management.
- **Department Management** adds hospital units to both workspaces. Use a short code beginning with a letter. Deletion archives a unit and keeps its records. Reassign non-admin staff first, including suspended users. At least one department must remain. Enter the original code and name to restore a unit.
- **Connectivity** saves offline test gateway profiles for HL7 v2 / MLLP or FHIR REST. Choose a department, enter a fictional device label, test host and port, and review the TLS setting. Do not enter credentials or patient information. Saving does not contact equipment, verify connectivity or import measurements.

## Management demo

Use **Time clock** in the management header to start or finish work in the selected department. An active scheduled shift is used when available. Otherwise PMS records an unscheduled shift. Signing out leaves the shift open. Staff see their own history and administrators can review department attendance under **Staff → Staff & shifts**. Times come from the workstation and are displayed in local time.

Dashboard Overview shows four metrics and two work lists for the signed-in role and selected department. Select a metric to inspect matching records. The administrator sees patient totals including archived charts, today's appointments excluding cancellations and no-shows, course enrollments including completions, and monthly receipts after refunds. The seven-day charts show daily registrations, visits, enrollments and receipts. Seed patients lack registration times and are excluded from the registration trend.

Use the search filter to find patients, medical record metadata, appointments, prescriptions and courses within the current role and department. Press Enter to open the first result or Escape to clear. To populate personal clinical lists, an administrator opens **Patients → Patient directory → View chart → Care assignments** and selects an active clinician in that department. Assignments filter personal metrics and do not grant department access. Appointment schedules remain department-wide because provider names are free text.

Administrators can assign, complete and reopen department **Tasks**, create **Courses**, enroll active staff and record completion. These are local training records without accreditation. **Appointment reminders** stores a single schedule, channel selection, templates and preferences per department. The preview uses fictional values and displays lead times at or above the cutoff. Audience and stop rules are saved for reference only. No scheduler runs and no messages are sent. These records are part of the same versioned department checkpoints as patient records.

Appointments and daily clinical activity use the workstation calendar. Financial reports and expiry dates use UTC. Revenue counts receipts less refunds. The occupancy percentage uses all configured beds, including beds awaiting cleaning. An em dash indicates missing capacity.

Use fictional data only. This single-workstation demonstration grants management access by staff role and department. Administrators can exercise all workflows. Reception handles registration, scheduling and queues. Clinical staff manage encounters and admissions. Pharmacy, laboratory, coordinator and accounting accounts have task-specific views.

1. Choose a department. Register a fictional patient or select a seeded example.
2. Open **Appointments → Calendar** for the monthly schedule. Choose a day to see visit details, or use Week, List or Awaiting confirmation. List includes cancelled visits and no-shows. Use **Set schedule** to add provider hours. Under **Book appointment**, search by name or MRN, choose the date and provider, then select an available half-hour slot. Walk-ins use **Patients → Waiting room**.
3. Call the patient and start a consultation in **Medical Record → Consultations**. For roles with encounter access, **Patients → Out Patients** lists open consultations and **In Patients** lists active admissions. Review the visit to create a note or fill the four SOAP fields. Both produce drafts for signing. Document uploads accept UTF-8 text up to 32 KiB.
4. Assign a bed and optionally link a synthetic monitor. Open monitoring from the patient chart. A link points to a separate simulation scenario. Registration never generates observations.
5. Receive stock before placing an order. Dispense before recording administration. Lab collection, result entry, verification and amendments are separate actions.
6. Create a service before invoicing. Each invoice covers one service with quantity in USD. Payments, insurance statuses and adjustments are manual. Reports and receipts export JSON.

**Appointment payments** are available to administrators and reception during booking and via **Payment** in the agenda. Choose Later to defer billing, Cash to confirm receipt, Medical insurance to record a submitted claim, or PesePay to save a sandbox payment request. A claim stays outstanding until reimbursement is recorded. Open hosted checkout from the saved appointment and select **Check status** to verify settlement. See the [sandbox setup and test guide](docs/PESEPAY_INTEGRATION.md). Use fictional details only.

The management store is `pms-management-demo.sqlite3` in Tauri's app data directory. Each department owns its own versioned snapshot. A stale write requires refresh. Transfers stay within a department. The optional PesePay sandbox relay is separate from the local management store. There is no live payment processing or external clinical integration. Management records are excluded from monitoring AI requests.

**Recovery** — Administrators can save and restore the last five department checkpoints in Activity. Restoring preserves the current state as an undo point and retains activity history. For a separate backup, close PMS, copy the entire app data directory to a protected location and verify the copy. To recover, close PMS, preserve the current directory and restore the complete matching backup before reopening. Check roles, department scope and record counts. Checkpoints alone cannot recover a lost device.

Run `npm test` and `npm run build`, then `node scripts/test-workspaces.mjs` for the headless smoke test. Set `PMS_BROWSER` to a Chromium-compatible executable if needed. The smoke test uses synthetic IPC responses. Native login, external integrations, accessibility and installed bundle checks require separate release validation.

PMS is a Tauri 2 desktop application with a React/TypeScript frontend and a Rust simulation backend. It presents ICU-style patient monitoring data, vital signs, laboratory results, medications, alerts, NEWS2 scoring, and estimated SOFA information.

## Contents

- [Features](#features)
- [Compatibility](#compatibility)
- [Setup](#setup)
- [Development](#development)
- [Validation](#validation)
- [Data](#current-data-source)
- [Release bundles](#release-bundles)
- [Support](#support)

## Features

- ICU patient roster and patient detail views
- Vital-sign and laboratory-result trajectories
- Medication events and clinical alerts
- NEWS2 scoring and estimated SOFA information
- Tauri desktop packaging for Windows and Linux

## Compatibility

| Platform | Status | Native webview/runtime |
| --- | --- | --- |
| Windows 10/11 | Supported | Microsoft Edge WebView2 |
| Linux | Supported | WebKitGTK 4.1 |

The frontend is shared across platforms. The Rust/Tauri layer is platform-aware and currently contains no application-level Windows-only APIs.

## Current data source

The application currently runs on synthetic ICU scenarios generated by `src-tauri/src/data.rs` and mapped into the Rust models in `src-tauri/src/models.rs`. This is demonstration data, not real clinical information.

MIMIC-IV is not a direct drop-in replacement. It is an event-based relational database using tables such as `patients`, `admissions`, `icustays`, `chartevents`, `labevents`, and `inputevents`. An adapter is required to select ICU stays, normalize item IDs and units, resample irregular observations into snapshots, calculate NEWS2/SOFA fields, and map records into `PatientCohortRecord`.

MIMIC-IV v3.x contains approximately 364,627 patients, 546,028 hospital admissions, and 94,458 ICU stays, covering 2008–2022. The full download is approximately 10–11 GB compressed and roughly 60–80 GB when extracted. Access requires PhysioNet credentialing and a data use agreement.

- [MIMIC-IV documentation](https://mimic.mit.edu/docs/iv/)
- [MIMIC-IV v3.1 on PhysioNet](https://physionet.org/content/mimiciv/3.1/)

## Setup

- Node.js and npm
- Rust and Cargo

Install the platform prerequisites before installing the project dependencies.

### Windows

Install:

- Microsoft C++ Build Tools with **Desktop development with C++**
- Microsoft Edge WebView2
- Rust through [rustup](https://rustup.rs/)
- Node.js LTS

### Linux (Debian/Ubuntu)

```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev \
  build-essential curl wget file libxdo-dev libssl-dev \
  libayatana-appindicator3-dev librsvg2-dev
```

For Fedora, Arch, or another distribution, install the equivalent Tauri WebKitGTK 4.1, OpenSSL, GTK, AppIndicator, librsvg, and compiler packages.

Install the project dependencies:

```bash
npm install
```

If running from Snap-packaged VS Code, clear its GTK variables before starting Tauri:

```bash
unset GTK_PATH GTK_EXE_PREFIX GTK_IM_MODULE_FILE GTK_MODULES
```

## Development

```bash
npm run dev
npm run tauri -- dev
```

The Vite development server uses `http://localhost:1420`.

On Windows, run the commands in PowerShell or Command Prompt. On Linux, run them in a regular system terminal when possible; Snap-packaged VS Code can inject incompatible GTK library paths.

## Validation

```bash
npm run build
cargo check --manifest-path src-tauri/Cargo.toml --no-default-features
```

## Release bundles

`src-tauri/tauri.conf.json` sets `"targets": "all"`. On Linux this requests all supported Linux bundle types for the installed tooling, including Debian, RPM, AppImage, and Pacman packages.

To build only a Debian package:

```bash
npm run tauri build -- --bundles deb
```

The package is written under `src-tauri/target/release/bundle/deb/`.

## Project structure

```text
src/                         React/TypeScript frontend
src-tauri/src/                Rust backend and simulation engine
src-tauri/src/data.rs         Placeholder cohort data
src-tauri/src/models.rs       Shared Rust data models
src-tauri/tauri.conf.json     Tauri build and bundle configuration
```

## Support

For setup problems, first verify the platform prerequisites, Node/Rust versions, and the output of `npm run build` and `cargo check --manifest-path src-tauri/Cargo.toml --no-default-features`. Report reproducible issues with the operating system, distribution/version, command used, and complete error output.

## Contributing

Keep frontend changes in `src/`, backend changes in `src-tauri/src/`, and update this README when setup or platform support changes. Run the validation commands before opening a pull request.

## Sign in with Google

Configure a **Desktop app** OAuth client in Google Cloud for this deployment. Complete the consent screen setup and add your staff accounts as test users if the OAuth app is in testing. See [Google's desktop OAuth guide](https://developers.google.com/identity/protocols/oauth2/native-app).

Set `PMS_GOOGLE_CLIENT_ID` in the environment of the desktop app. If the downloaded desktop client configuration includes a client secret, also set `PMS_GOOGLE_CLIENT_SECRET`. Restart PMS after changing these settings. Keep the downloaded configuration outside the repository.

On first use, enter your existing PMS username and password, select **Link a Google account**, and click **Continue with Google**. Choose your account in the browser and return to PMS. Subsequent sign-ins on that PMS database need only **Continue with Google**. The account keeps its local staff roles and password login. PMS stores the Google account identifier locally and discards the Google access token after checking the identity.

## Department access

Administrators can choose which departments each non-administrator staff account can monitor from **Staff**. Newly created staff default to the ICU; existing accounts retain access to all departments after the access-control update. Administrators can monitor all departments.

## AI patient chat (demonstration only)

The patient detail panel includes an optional **AI insights** chat. Configure its provider, API key, and model from **AI settings** in the account dropdown. OpenRouter models are loaded from its live catalog; OpenAI, Anthropic, and DeepSeek model IDs can be entered directly. API keys are saved in the operating system credential store, with a separate saved key for each provider. When a staff member asks a question, PMS sends the selected patient's current and historical observations, labs, NEWS2 and SOFA estimates, contributing factors, admission diagnosis, department, active alert details, medication events, and recent chat turns to the selected provider. Direct identifiers and demographics (name, record ID, bed, age, and gender) are excluded. Requests are not stored by PMS. Do not send real patient records to this demonstration feature.

The OpenRouter free endpoint explicitly prohibits sending personal data. PMS currently uses synthetic demonstration data; do not connect this feature to real patient records. The generated text is not clinically validated and is not diagnosis or care guidance. Independently review the source data. This feature is not for clinical use.
