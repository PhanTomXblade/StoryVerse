# Architecture

The Android app uses Expo Router, React Native, NativeWind, Reanimated, gesture handling, and Expo SecureStore. It has five tabs for Explore, Library, Create, Chats, and Profile. Cached public story metadata and previously loaded images support discovery during network interruptions. Authentication, private content, and AI generation require the API.

The Express API exposes authenticated JSON routes and an NDJSON response stream for interactive turns. It connects MongoDB through Mongoose and calls the AI provider, Cloudinary, Google Play, password-reset mail, and Expo push from server-owned routes.

## Continuity

A playthrough snapshots the story and cast at creation. Story Mode and Roleplay Mode share one session document. The mode changes the prompt and presentation. It keeps the same chapter state, decisions, conversations, relationships and journal. Each completed turn has a client request ID. Replaying a saved request returns the stored session. Optimistic concurrency protects simultaneous writes. Edits and regeneration replace the latest turn in its mode and recompute derived state.

The AI receives the current scene, recent turns, a summary of older turns, relevant facts, and a short event journal. Facts removed through the memory controls are suppressed in memory retrieval, and exact occurrences are redacted from future dialogue context. Messages and memories can be removed together through session deletion.

## Release scope

The source includes purchase verification for one subscription product and one consumable image-credit product. It uses Google Play acknowledgement for subscriptions and consumption for image-credit packs. Premium voice, message-credit products, and Real-time Developer Notifications still need implementation. The subscription status endpoint refreshes verified entitlements on demand. Test purchases, refunds, and cancellation behavior in Play before enabling products. Community moderation has authenticated API endpoints for review and unpublishing. Character discovery currently lives inside story and creator pages.

The onboarding and launcher use an original StoryVerse mark. The featured art is [The Hollow Crown cover](../mobile/assets/hollow-crown.png), created with the built-in imagegen tool.

> Portrait 4:5 cinematic cover painting for original dark fantasy novel The Hollow Crown. A lone cloaked traveler seen from behind, centered beneath a massive gothic arch with violet light spilling from a distant castle, barren mountains, faint stars and drifting mist. Dark blue and plum shadows, luminous purple atmosphere, painterly realism, visually compelling thumbnail, lower quarter darker for an app text overlay. Image only, no lettering, no symbols, no watermark.

