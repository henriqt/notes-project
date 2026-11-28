# Changelog

## 0.3.0 - 2026-11-27

### Added

- Trash on the server: with sync on, deleted notes go to the server trash and follow the account between devices.
- API endpoints `GET /api/notes/trash`, `POST /api/notes/{id}/restore`, `DELETE /api/notes/{id}/permanent` and `DELETE /api/notes/trash`.
- `DeletedAt` column in the `Notes` table, added automatically on startup.
- New logo and README, with the API reference moved to `docs/API.md`.

### Changed

- `DELETE /api/notes/{id}` moves the note to the trash instead of removing it. A trashed note answers `404` on `GET /api/notes/{id}` and `PUT /api/notes/{id}`.
- Restoring a note whose deletion already reached the server brings back the same note, so it needs a login and a connection.
- **Delete for good** and **Empty** also remove the notes from the server.
- The extension is now called **drawers**, with a dark wood theme, a serif font for titles, and new icons.
- The sync deletion confirmation says that deleted notes go to the server trash and can still be restored.

### Fixed

- The API builds without nullable warnings.

### Upgrade notes

- Update the API and the extension together: the extension 0.3.0 needs the new trash endpoints.
- Existing databases get the `DeletedAt` column on the next API startup. No manual migration is needed.

## 0.2.0 and earlier

- Local-first Markdown editor with an Edit / Preview toggle
- Markdown preview styled like GitHub, with task lists and clickable checkboxes
- Heading ids and `#` links inside the preview
- Side panel UI with a notes drawer, search, and bookmarks
- Notes anchored to pages, with the **+** button and the context menu
- Save selection as note, as a quote with a link to the page
- Drawer grouped by the site where each note was created, with the current site first
- Optional sync with conflict resolution and deletion confirmation
- Local trash with restore for deleted notes
- Backup export and import as JSON
- Side panel reopens on the last screen
- Login and registration inside the side panel
- JWT API with PostgreSQL, rate limiting, and input validation