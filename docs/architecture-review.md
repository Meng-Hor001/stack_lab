# StackLab architecture review

Reviewed the local working tree on 17 December 2026 against the Rust architecture guide, module requirements, desktop UX and data guide, and [Overview frame 03](https://www.figma.com/design/3jY3ODodhCzPJ0TutkuPTy/StackLab-Desktop-UI?node-id=4-65). The package version remains 0.1.0. This review covers source structure and the workspace and Overview changes. Release acceptance is still open.

## Findings in priority order

| Priority | Evidence and effect | Recommended change |
| --- | --- | --- |
| High before release | The packaged app has no verified restart or live engine acceptance run in this review. Database reopen tests exercise the adapter directly. | Test the packaged Linux app with a disposable engine and the sequence below. |
| Medium | `backend/src-tauri/src/application/mod.rs` stores concrete Docker clients in Session and passes Docker directly into change. `commands/mod.rs` also orchestrates inventory reads and verification. The lifecycle use case cannot accept a simple fake engine. | Introduce an engine port in domain, move inventory orchestration to application and test target changes and disconnection with a fake. |
| Medium | `frontend/src/inventory.ts` mixes demo fixtures, engine selection, IPC and filtering. Dock and Monitor call engine commands directly. App, EngineCenter and ResourceView live under components alongside reusable controls. | Move engine calls behind typed functions in ipc, isolate demo fixtures, then migrate existing page components into screens as they change. |
| Medium | The workspace adapter links native SQLite through a private Rust binding. The guide recommends SQLx. Only schema version 1 and initial creation exist. | Validate OS linking on Windows and macOS. Before schema 2, add backup and restore tests, ordered upgrades and foreign key verification. Adopt SQLx when available. |
| Medium | Desktop tests and engine tests have separate manifests. The root Cargo workspace excludes backend/engine. A workspace-only test run skips its standalone suite. | Keep the separate Linux CI step and include both suites in local checks. Add the planned shared tests/fixtures directory for a disposable stack. |
| Low | A workspace can reference several engines. Selecting it keeps the current engine connected. Only Overview filters by workspace. | Keep the engine explicit. Extend filtering to other inventories if resource membership expands. |

## Folder and dependency checks

The repository uses frontend and backend/src-tauri in place of the guide's illustrative ui and src-tauri paths. The current build configuration resolves those paths correctly. Renaming the roots offers no functional benefit.

| Path | Responsibility | Result |
| --- | --- | --- |
| backend/src-tauri/src/main.rs | Startup and command registration | Aligned |
| backend/src-tauri/src/commands/workspace.rs | Tauri boundary, app data path, blocking job and transaction creation | Aligned |
| backend/src-tauri/src/application/workspace.rs | Validation, selection, deletion fallback and reference rules through Store | Aligned |
| backend/src-tauri/src/domain/workspace.rs | Workspace types and Store contract without Tauri or SQLite imports | Aligned |
| backend/src-tauri/src/adapters/sqlite/ | Bound parameters, transactions, platform binding and storage tests | Aligned by responsibility, library differs |
| backend/src-tauri/migrations/001_workspaces.sql | Initial schema, active selection and cascading references | Initial version only |
| frontend/src/screens/Overview.tsx | Snapshot, filters, stale state and inspection navigation | Aligned |
| frontend/src/components/WorkspacePicker.tsx | Workspace dialog and deletion confirmation | Aligned |
| frontend/src/state/Workspaces.tsx and frontend/src/ipc/workspaces.ts | Shared state and typed desktop calls | Aligned |
| frontend/src/workspaces.ts | Preview store, workspace types and reference filtering | Separate from desktop persistence |
| frontend/tests/ | Node model tests | Missing end-to-end interaction coverage |

## Verification

- Rust desktop passed 17 tests. One live Docker lifecycle test was ignored. The engine passed four tests separately.
- All 20 individual frontend tests passed across five files. TypeScript, the Vite production build, the Linux Rust debug build, rustfmt and Clippy with warnings denied passed.
- A temporary React server-render check covered the six demo services, counts, controls, loading, empty, paused and disconnected output. The sandbox blocked a local HTTP server and headless Firefox failed to launch. Clicks, keyboard navigation and pixel alignment remain unverified.
- Workspace tests cover independent database opens, Unicode rename, duplicate handling, selection, rollback, unknown schema rejection, isolation and deletion. No live Docker resources were changed.

## Packaged acceptance sequence

1. Start with a clean app data directory and a disposable local engine. Create QA, add a container from Overview, then select This workspace.
2. Switch to Development and confirm the reference is absent. Return to QA, quit and reopen. Confirm the active workspace and container reference survive.
3. Test two engine profiles with identically named services. Verify each shows only its own IDs. Disconnect and refresh. Confirm the snapshot is marked disconnected and actions are disabled.
4. Rename QA, reject a duplicate name, cancel deletion once and then confirm. Verify Docker inventory remains unchanged and the last remaining workspace cannot be deleted.
5. Use the keyboard to open and close dialogs, change filters and inspect a row. Compare the layout at desktop and compact widths.

Saved HTTP templates, credential storage and request history are outside these four features. The workspace database stores names, selection and references only.
