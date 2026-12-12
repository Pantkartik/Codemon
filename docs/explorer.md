# Workspace explorer

How the shared file tree is stored, validated and kept consistent. Code: `frontend/src/features/explorer/`,
server guard in `backend/src/collab/fileTree.js`.

## Data model (Yjs document, one per room)

| Map | Key → value | Purpose |
| --- | --- | --- |
| `files` | path → `Y.Text` | File contents. Unchanged, so existing rooms keep working. |
| `folders` | path → `true` | Explicit folders, so empty folders exist and survive deleting their last file. Folders implied by file paths still render. |
| `history`, `blame` | path → metadata | Move with the file on rename, removed on delete. |

Every structural operation (`fileOps.js`) validates, then applies all its changes in **one Yjs transaction**, so a collaborator
sees the old tree or the new one, never half a rename.

## Rules

Paths are relative and `/`-separated. A name may not be empty, `.` or `..`, contain `/ \ : * ? " < > |` or control characters,
start or end with a space, end with a dot, or exceed 100 characters. Paths are capped at 240 characters and 12 levels.
Duplicates are rejected case-insensitively (a checkout on macOS or Windows would otherwise collide). The same rules run on the
server, which removes newly added invalid entries, so a modified client cannot persist a path that breaks everyone else.

## Why the earlier tree broke

`buildFileTree` assumed a path was never both a file and a folder prefix. Creating `x` and `x/y` (or any name such as
`constructor`) threw during render; with no error boundary React unmounted the whole app, which closed the collaborator's
connection, and because the document is persisted the same crash happened at every login. The tree builder now never throws
(skips invalid entries, folder wins a clash, `Map` children), an `ErrorBoundary` wraps the explorer and the app, and the
Yjs document is created per room instead of being reused across rooms.

## Known limits

- Renaming a file copies its `Y.Text`; keystrokes sent to the old text by someone mid-edit during the rename are not carried over.
- A file and a folder with the same name created concurrently both stay in the document; the tree shows the folder and notes
  that one entry is hidden.
- Rooms have no read-only role today (every member can edit), so the explorer takes a `canEdit` prop that is always true. When a
  viewer role is added, pass it there and enforce it on the server as well.
- Expansion state is a per-user, per-room preference in `localStorage`, not shared.
