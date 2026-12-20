# Project Handoff

Updated 2026-12-20

## Appointment payments

The management UI changes below were published to main as `c857aac`. New appointment payment work is local. Administrators and reception can defer billing or choose cash, medical insurance or PesePay during booking or from the agenda. A submitted claim stays unpaid. The optional PesePay relay targets the sandbox only. See `docs/PESEPAY_INTEGRATION.md` for the setup, trust boundary and outstanding production requirements. No merchant secrets or live transactions were used.

- React changes cover `AppointmentPayment.tsx`, `Schedule.tsx`, `Operations.tsx`, `ManagementApp.tsx`, shared props and CSS in `src/management`. Rust appointment payments and gateway checks are in `src-tauri/src/management/payments.rs`, with dispatch and ledger guards in `management.rs` and `management/operations.rs`.
- `scripts/pesepay-sandbox.mjs` uses Node 24 and a private SQLite file on the gateway host. Only an authenticated status lookup can settle an online invoice. Actual provider sandbox testing requires sandbox credentials and a reachable callback endpoint. No charge should be attempted against a live merchant.
- TypeScript, Vite, five frontend scripts, the offline gateway contract tests in `scripts/test-pesepay.mjs` and Chromium smoke tests with synthetic IPC passed. The browser test covers all three methods. All 55 Rust tests and doc tests passed after the rebuild.

## Management UI

The latest work adapts the PMS management workspace to the visible ZimDoc sidebar and public preview. The subscription blocked access to parts of ZimDoc. The calendar layout and transition timings are PMS design decisions. Only synthetic records were used. No new persistence was added for this UI pass.

- The grouped navigation and role filters are in `src/management/Navigation.tsx` and `ManagementApp.tsx`. Patient lists in `Care.tsx` use Open and Admitted encounter states. The admin shortcuts in `roleOverview.ts` prioritize registration and appointments.
- `Schedule.tsx` displays local appointment dates and filters half-hour slots by provider hours and patient conflicts. The Rust booking command remains authoritative. `shared.tsx`, `Reminders.tsx` and `management.css` provide search dialogs, inline choices, responsive styling and motion.
- See `README.md` and `docs/ZIMDOC_FEATURE_REFERENCE.md`. Tests changed in `test_care.tsx`, `test_management.tsx` and `scripts/test-workspaces.mjs`.
- All five frontend scripts, TypeScript, Vite build, Chromium smoke test with simulated IPC and 51 offline Rust tests passed. Vite still warns about bundle size. Desktop and narrow previews were checked. No live patient information, native release bundle or external integration was tested.
- For release QA, open the native app with a fictional department, set provider hours, book a visit and verify it after relaunch. Check the calendar against the live ZimDoc screen if access becomes available.

## Earlier work on 2026-12-08

## Current work

The current request adds administrator-managed department access for staff. Implementation and checks are complete; changes for this request are uncommitted.

## Verified state

- The feature work was based on `3e63045` (`feat: polish clinical dashboard experience`) on `main` / `origin/main`.
- AI insights is a patient-data chat configured from the account dropdown's **AI settings**. It supports OpenRouter (live model catalog), OpenAI, Anthropic, and DeepSeek; provider-specific API keys are stored in the OS credential store.
- The request includes current and historical snapshots, labs, NEWS2/SOFA estimates, contributing factors, diagnosis, department, active alerts, medication events, and recent chat turns. It omits name, record ID, bed, age, and gender. Keep it on synthetic data; never send real patient records.
- Assistant responses render Markdown in `src/components/MarkdownMessage.tsx`.
- The chat has suggested patient-data questions and preserves recent conversation context.
- Acknowledged alerts disappear from the patient detail panel and acknowledged critical NEWS2 alerts leave the high-risk notification list.
- The app opens to Overview. Global keyboard shortcuts ignore editable controls.
- Administrators assign one or more departments to each non-admin staff account. New staff default to ICU; existing accounts migrate with access to all departments. Administrators retain all-department access.
- Department grants are stored in the local auth database, included in sessions and staff summaries, and enforced on patient-state feeds, patient-detail reads, and alert actions. Feeds carry the current allowed-department list so the UI updates after a grant change.
- Windows GitHub Actions linker failures were caused by `.cargo/config.toml` forcing `TMP` and `TEMP` to `.cargo/tmp` while clean runners did not create that directory. CI and release workflows now create it before Rust tooling runs, and `.cargo/tmp/` is gitignored.

## Checks already run

- `npm.cmd run test:ui`: 8/8 passed.
- `npm.cmd run build`: passed; Vite reported the existing large-chunk warning.
- `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features ai_insights::tests`: 5 passed.
- Latest department-access check: `npm.cmd run test:ui` 8/8 passed, `npm.cmd run build` passed with the large-chunk warning, and `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features` 24/24 passed.
- The Windows workflow temp-directory change was checked by executing its PowerShell directory-creation command locally. GitHub Actions itself has not been rerun yet.
- No live OpenRouter call was made and no API key was inspected.

## Department access files changed in the current request

- `src-tauri/src/auth.rs`, `src-tauri/src/models.rs`, `src-tauri/src/engine.rs`, and `src-tauri/src/lib.rs`
- `src/types.ts`, `src/App.tsx`, `src/components/Sidebar.tsx`, `src/components/AdminPanel.tsx`
- `README.md`, `GLOSSARY.md`
- `.github/workflows/ci.yml`, `.github/workflows/release.yml`, `.gitignore`

Do not include `lovable-ui-reference/` or `.cargo/tmp/` in any future commit. Do not include generated build output or secrets.

Graphify's cached report is stale, and the `graphify` CLI was unavailable on the last attempt. Verify current source directly. No `GLOSSARY.md` or ADR file was found.

## Git notes

The prior feature commit is `6a8e8c8` (`feat: improve patient insights and alert handling`). Department-access changes are currently uncommitted. Check `git status`, `git log`, and `main` versus `origin/main` before making further changes.

## New chat

The available tools cannot create a new conversation. To continue in a new chat, provide this file and the repository path; verify the workspace and Git state before acting.
