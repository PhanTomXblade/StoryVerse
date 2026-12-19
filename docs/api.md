# REST API

The base path is `/api`. Authenticated requests use `Authorization: Bearer <access token>`. Validation failures return an `error` string with an HTTP error status. `GET /health` reports MongoDB readiness.

| Resource | Routes |
|---|---|
| Session access | Guest mode uses `POST /auth/guest` with the installation credential. Account mode enables `POST /auth/register`, `/login`, `/google`, `/forgot-password`, and `/reset-password`. Both modes use `POST /auth/refresh` and `/logout`, and `GET/PATCH/DELETE /auth/me`. |
| Stories and worlds | `GET/POST /stories`, `GET/PUT/DELETE /stories/:id`, `POST /stories/draft`, `POST /stories/draft-character`, `POST/DELETE /stories/:id/bookmark`, `POST /stories/:id/remix`, `POST /stories/:id/report`. |
| Cast | `POST /characters`, `GET/PUT/DELETE /characters/:id`, `POST /characters/draft`. The editor can save story, world, and cast changes together through the story update route. |
| Shared sessions | `GET/POST /sessions`, `GET/DELETE /sessions/:id`, `POST /sessions/:id/switch-mode`, `GET/POST /sessions/:id/messages`, `GET/PUT /sessions/:id/memories`. |
| AI convenience routes | `POST /ai/story`, `POST /ai/roleplay`, `POST /ai/regenerate`. Each accepts the shared session ID. |
| Groq keys | `GET/POST /api-keys`, `PUT /api-keys/active`, `PATCH/DELETE /api-keys/:id`, `POST /api-keys/:id/limits`. Key values are write-only. |
| Images | `GET /images`, `POST /images/upload`, `DELETE /images/:id`. The previous generation route returns 501 while Groq is the configured provider. |
| Google Play | `GET /subscriptions/plans`, `GET /subscriptions/status`, `POST /subscriptions/verify`, `POST /subscriptions/credits/verify`. |
| Community | `GET /community/creators/:id`, `PUT /community/creators/:id/follow`, `PUT /community/creators/:id/block`, `GET /community/blocks`, `GET/PUT /community/reactions/:storyId`. |
| Moderation | `GET /community/moderation/reports`, `PATCH /community/moderation/reports/:id`. |
| Notifications | `POST/DELETE /notifications/device`. |

A turn accepts a UUID `requestId` and an action (`open`, `continue`, `respond`, `edit`, or `regenerate`). Responses and edits accept `text`. Roleplay may send an active `speaker` or an `image` owned by the account. Pass `Accept: application/x-ndjson` for streaming. The stream emits JSON lines containing `delta` text and a final `session`, or an `error` event. The server saves a turn only after the provider returns a valid response.

Session `setup.replyLength` accepts `short`, `balanced`, or `long`. It guides the visible AI reply in both modes, including regenerations. New and older sessions without a saved choice use `balanced`. Send the setup to `POST /sessions/:id/switch-mode` with the current mode to update the setting.

Session `setup.provider` accepts `groq` (default) or `local` and follows
the same update path. Local LoRA v1 uses the worker at
`127.0.0.1:4318` by default. Text turns use the same response and streaming
formats, with the local worker emitting a completed text delta. A local
turn with an image returns 422. An offline worker reports an error so
the player can retry locally or explicitly switch to Groq.

