CREATE TABLE workspaces (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')),
    revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE selection (
    slot INTEGER PRIMARY KEY CHECK(slot = 1),
    workspace_id TEXT NOT NULL REFERENCES workspaces(id)
);
CREATE TABLE pins (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    container TEXT NOT NULL,
    PRIMARY KEY(workspace_id, scope, container)
);
PRAGMA user_version = 1;
