# Database

MongoDB stores user accounts, refresh tokens, stories, story sessions, bookmarks, reports, generated and uploaded images, notification devices, subscriptions, quota usage, reactions and creator connections.

The story document embeds world and plot settings and its cast. A playthrough embeds its immutable story snapshot and ordered turns, with a mutable current mode, setup, summary, and memorable facts. Each turn includes the request ID, mode, participant input and provider output. The journal, relationship scores and chapter state are derived from the same turn history. This layout keeps edits and mode switching as a single versioned MongoDB document update. Sessions have a 240-turn limit.

Images are stored in Cloudinary, with URL, provider asset ID, prompt, owner and optional story ID in MongoDB. Credits are reserved through a conditional atomic decrement before image generation. Subscriptions store encrypted Google Play tokens and unique token digests, with an expiry and verification timestamp. A daily quota document uses an atomic counter and a TTL. JWT secret rotation requires re-verifying existing subscriptions because the secret supplies the encryption key for stored Play tokens.

Indexes support unique emails and Google subjects, unique refresh digests and TTL, owner and recency queries, public discovery, reactions, bookmarks, and connected creators. A dedicated index ensures a user can have only one reaction and bookmark per story. API list routes use bounded pagination. Public story representations exclude plot secrets and character instructions.

