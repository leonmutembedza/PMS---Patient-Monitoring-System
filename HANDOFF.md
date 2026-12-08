# Project Handoff

Updated: 2026-12-08

## Current work

The user requested tests, commit, and push. The implementation and focused checks are complete. Verify the newest Git state before taking any follow-up action.

## Verified state

- The feature work was based on `3e63045` (`feat: polish clinical dashboard experience`) on `main` / `origin/main`.
- AI insights is a patient-data chat using OpenRouter model `nvidia/nemotron-3-ultra-550b-a55b:free`; the process reads `OPENROUTER_API_KEY`.
- The request includes current and historical snapshots, labs, NEWS2/SOFA estimates, contributing factors, diagnosis, department, active alerts, medication events, and recent chat turns. It omits name, record ID, bed, age, and gender. Keep it on synthetic data; never send real patient records.
- Assistant responses render Markdown in `src/components/MarkdownMessage.tsx`.
- The chat has suggested patient-data questions and preserves recent conversation context.
- Acknowledged alerts disappear from the patient detail panel and acknowledged critical NEWS2 alerts leave the high-risk notification list.
- The app opens to Overview. Global keyboard shortcuts ignore editable controls.

## Checks already run

- `npm.cmd run test:ui`: 8/8 passed.
- `npm.cmd run build`: passed; Vite reported the existing large-chunk warning.
- `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features ai_insights::tests`: 5 passed.
- No live OpenRouter call was made and no API key was inspected.

## Commit scope

Include reviewed source, tests, README, AGENTS.md, and this handoff. Exclude `lovable-ui-reference/` and `.cargo/tmp/`. Do not include generated build output or secrets. `src-tauri/src/auth.rs` contained formatting-only changes and has been restored.

Graphify's cached report is stale, and the `graphify` CLI was unavailable on the last attempt. Verify current source directly. No `GLOSSARY.md` or ADR file was found.

## Git notes

Check `git status`, `git log`, and the relation between `main` and `origin/main` before making further changes. This handoff is committed alongside the feature work.

## New chat

The available tools cannot create a new conversation. To continue in a new chat, provide this file and the repository path; verify the workspace and Git state before acting.
