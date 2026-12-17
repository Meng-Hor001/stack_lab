# StackLab architecture review

Phase 1, 17 December 2026. The starting commit was `9b6e370`. The review used the Rust architecture, module requirements, desktop UX and data guides. The package version remains 0.1.0. The existing repository roots and [desktop design](https://www.figma.com/design/3jY3ODodhCzPJ0TutkuPTy/StackLab-Desktop-UI?node-id=0-1) are unchanged.

## Backend

| Location | Responsibility |
| --- | --- |
| Cargo.toml and backend/src-tauri/src/main.rs | Desktop workspace, concrete Docker session wiring and Tauri command registry |
| backend/src-tauri/src/commands | Deserialize input, delegate blocking work, present native confirmations and serialize failures |
| backend/src-tauri/src/application | Session identity, inventory snapshots, lifecycle confirmations, health request policy and workspace operations |
| backend/src-tauri/src/domain | Data types, validation, engine capabilities and workspace store contract |
| backend/src-tauri/src/adapters | Docker API, CLI, platform setup, metrics, resource projection and SQLite |
| backend/src-tauri/migrations | Numbered SQL schema files embedded in the desktop build |
| backend/engine | Standalone Linux engine manager and setup tooling, built and tested with its own manifest |
| scripts and .github/workflows | Packaging scripts and platform build jobs |

The application and domain modules import neither Tauri nor concrete Docker adapters. The application takes an engine provider and separate identity, inventory, lifecycle and monitoring contracts. The tests use a fake provider and an injected health probe. The concrete adapter owns platform socket selection and process execution.

Each engine profile has its own lock. Mutations retain the lock through confirmation. The application rechecks the selected container, confirmation age and server identity before acting. A failed inventory read cannot replace a valid snapshot with a misleading empty list.

## Frontend

| Location under frontend | Responsibility |
| --- | --- |
| src/main.tsx and src/App.tsx | Bootstrap and navigation. The Containers screen stays mounted to retain request drafts. |
| src/screens | Containers, Overview, Engine Center, engine selection and shared resource inventory pages |
| src/components | Reusable display and interaction controls, dialogs, header, dock and charts |
| src/state | Shared inventory and selection state, engine session configuration and workspace provider |
| src/domain | Container, history, workspace and resource types and pure functions |
| src/inventory.ts | Binds the session to live or demo inventory at page load |
| src/ipc | Typed command methods, versioned error decoding and workspace routing |
| src/demo | In-memory inventory, workspace, log, request and metric fixtures |
| public and src/style.css | Existing icons, theme and shared utilities |
| tests | Node model, command boundary and isolation checks |

Only `ipc/client.ts` accesses the Tauri bridge. Desktop failures never activate demo inventory. Browser workspaces remain in memory. Tests guard these dependency boundaries. TypeScript also checks unused locals and parameters.

## Compatibility and storage

Existing command names and success payloads are unchanged. Tauri command failures now carry `version`, `code` and `message`. The bundled frontend uses the code for cancellation and uncertain outcomes. An external consumer that expected a rejected string must read the message field. Existing internal adapter errors still use strings, with conversion at the command boundary.

SQLite remains embedded through the platform library. The guide recommends SQLx, which was unavailable in the offline crate cache. No database service, new dependency or production data migration is required.

Schema 1 remains current. For future upgrades, append a numbered SQL file to the schema list in adapters/sqlite/migrations.rs. Set the corresponding user_version inside that script. Keep transaction control in the runner. Before upgrading an existing schema, the runner takes the SQLite write lock, creates an online backup beside the database and checks it. Each step checks version, SQLite integrity, foreign keys, the active workspace and the pins table. A failed step closes the transaction without committing. Newer schema versions and unrecognized nonempty databases are rejected.

Keep the verified pre-upgrade backup if manual recovery is necessary. Close the app, preserve the original database and any sidecar files together, verify a copy of the compatible backup in isolation and restore only with a matching application version. Never overlay a database while a previous write-ahead log is present.

## Verification and limits

- 23 desktop Rust tests, four standalone engine tests and 24 frontend tests passed. The ignored live Docker lifecycle test requires a disposable engine and local nginx:alpine image.
- Rust formatting, Clippy with warnings denied, the Linux Rust debug build, TypeScript and Vite production build passed.
- A temporary React server-render comparison produced identical markup for 39 cases against the starting commit. These covered demo, disconnected browser and mocked desktop sessions. This checks HTML and classes. It does not verify pixel layout, interactive focus or a packaged WebView.
- Upgrade tests used disposable SQLite databases and a test-only second schema. They covered backup readability, valid SQL containing a semicolon, invalid SQL and failed selection validation. No personal workspace database was opened.
- Windows and macOS linking, packaged restart, real socket changes and interactive desktop acceptance remain open. The guide’s shared HTTP fixture stack belongs with later integration work.

## Packaged acceptance sequence

1. Start with a clean app data directory and a disposable local engine. Create QA, add a container from Overview, then select This workspace.
2. Switch to Development and confirm the reference is absent. Return to QA, quit and reopen. Confirm the active workspace and container reference survive.
3. Test two engine profiles with identically named services. Verify each shows only its own IDs. Disconnect and refresh. Confirm the snapshot is marked disconnected and actions are disabled.
4. Rename QA, reject a duplicate name, cancel deletion once and then confirm. Verify Docker inventory remains unchanged and the last remaining workspace cannot be deleted.
5. Use the keyboard to open and close dialogs, change filters and inspect a row. Compare the layout at desktop and compact widths.

Saved HTTP templates, credential storage and request history are outside these four features. The workspace database stores names, selection and references only.
