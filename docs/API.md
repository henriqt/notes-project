# API reference

The API handles login and sync for the drawers extension. In local development it runs at `https://localhost:7269/api`, and Swagger is at `https://localhost:7269/swagger` (development only).

## Authentication

1. Create an account with `POST /api/auth/register`.
2. Get a token from `POST /api/auth/login`.
3. Send it on every request except `auth`: `Authorization: Bearer <your_jwt_token>`.

Tokens last 2 hours. After that the API answers `401`, and the extension turns sync off and asks the user to log in again. In Swagger, use the **Authorize** button with the token.

## Endpoints

| Method | Endpoint | Description | Access |
|---|---|---|---|
| POST | `/api/auth/register` | Creates an account with a username and a password. | Public (rate limited) |
| POST | `/api/auth/login` | Authenticates a user and returns a JWT token and the username. | Public (rate limited) |
| GET | `/api/users/me` | Gets the current user (id, username and creation date). | Authenticated |
| GET | `/api/notes` | Lists the current user's notes (the trash is not included). | Authenticated |
| GET | `/api/notes/{id}` | Gets a specific note. | Owner |
| POST | `/api/notes` | Creates a note. | Authenticated |
| PUT | `/api/notes/{id}` | Updates a note. | Owner |
| DELETE | `/api/notes/{id}` | Moves a note to the trash. | Owner |
| GET | `/api/notes/trash` | Lists the current user's trashed notes. | Authenticated |
| POST | `/api/notes/{id}/restore` | Restores a note from the trash. | Owner |
| DELETE | `/api/notes/{id}/permanent` | Deletes a trashed note for good. | Owner |
| DELETE | `/api/notes/trash` | Empties the trash. | Authenticated |

Every note query is filtered by the logged-in user. A note in the trash is hidden from `GET /api/notes/{id}` and `PUT /api/notes/{id}`, which answer `404` for it. `DELETE /api/notes/{id}/permanent` only works on notes that are already in the trash.

## Data models

### Note

Request (`POST /api/notes`) and (`PUT /api/notes/{id}`, which also sends `id`):

```json
{
  "title": "Reading list",
  "content": "- [ ] Read the Markdown guide",
  "isBookmarked": false
}
```

`title` accepts up to 200 characters and `content` up to 200,000.

Response:

```json
{
  "id": 1,
  "title": "Reading list",
  "content": "- [ ] Read the Markdown guide",
  "createdAt": "2026-11-08T14:32:00Z",
  "updatedAt": "2026-11-08T14:32:00Z",
  "isBookmarked": false,
  "deletedAt": null,
  "userId": 1
}
```

`deletedAt` is only filled for notes in the trash, and it is ignored in requests.

### Register and login

Request (`POST /api/auth/register` and `POST /api/auth/login`):

```json
{
  "username": "joao",
  "password": "myPassword123"
}
```

`username` must have between 3 and 32 characters (letters, numbers, `_` and `-`) and `password` between 8 and 72. Registering a username that already exists answers `409`, invalid data answers `400`, and too many attempts answer `429`.

Login response:

```json
{
  "token": "eyJhbGciOiJIUzI1NiJ9...",
  "user": {
    "id": 1,
    "username": "joao"
  }
}
```

## Local note (extension only)

Notes in `chrome.storage.local` carry a few extra fields. `serverId` and `baseHash` only exist after the first sync. `source` is never sent to the API, but a backup file includes it.

```json
{
  "id": 1762612320000,
  "title": "How the DOM works",
  "content": "> Selected text.\n\n[How the DOM works](https://developer.example.com/dom)\n",
  "isBookmarked": false,
  "createdAt": "2026-11-08T14:32:00.000Z",
  "updatedAt": "2026-11-08T14:32:00.000Z",
  "userId": 0,
  "serverId": 12,
  "baseHash": "3a7bd3e2360a3d29eea436fcfb7e44c7...",
  "source": { "url": "https://developer.example.com/dom" }
}
```