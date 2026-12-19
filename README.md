# StoryVerse

StoryVerse is an Android-only React Native and Expo app with an Express and MongoDB API. It supports manually authored and AI-drafted worlds, branching Story Mode, character roleplay, and a shared session with a journal, character relationships, and editable memories.

## Run locally

Use Node.js 22 or newer, MongoDB, JDK 17 and the Android SDK. From the repository root, install dependencies and copy the example configuration files.

```powershell
npm ci
if (-not (Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
if (-not (Test-Path mobile/.env)) { Copy-Item mobile/.env.example mobile/.env }
```

Set a random JWT secret of at least 32 bytes and your MongoDB URI in `backend/.env`. For live drafts and turns set `GROQ_API_KEY`. Start MongoDB and boot an emulator or connect an Android device with USB debugging. From the repository root, check the database and launch the API and Android development build together.

```powershell
npm start
```

Use `npm run db:check` to check the database by itself. The startup command reuses a healthy StoryVerse API when one is already running. Use `npm run android` to launch only the app or `npm run api` to run only the backend. The backend workspace installs the MongoDB client through Mongoose. The MongoDB server runs separately.

StoryVerse opens in guest mode by default. The app saves a private device credential in Android SecureStore so the same installation can resume drafts and stories without an account screen. Clearing app data or reinstalling can remove that credential. To restore account screens, set `STORYVERSE_ACCOUNT_SIGN_IN=true` in `backend/.env` and `EXPO_PUBLIC_ACCOUNT_SIGN_IN=true` in `mobile/.env`, then restart the API and rebuild the app.

To use Android Studio, open **Device Manager** and start the emulator you want to see before running the Android command. Expo launches StoryVerse on an Android device. It can connect to a headless emulator, so close any unused emulator or use `npm run android -- --device` to choose the target explicitly.

If the local preview APK is present in `artifacts`, use `npm start -- --preview` to install and launch it without recompiling. This APK connects to the local API from an Android emulator.

The standard Android emulator reaches the host API at `http://10.0.2.2:4000/api`. For a USB-connected physical phone, run `adb reverse tcp:4000 tcp:4000` and use `http://127.0.0.1:4000/api` in `mobile/.env`. The development variant permits local HTTP. Set `EXPO_PUBLIC_API_URL` to a hosted HTTPS API for distributed builds and keep `APP_VARIANT` unset in production. The server binds to loopback by default. Bind to the network interface when deploying behind a proxy and configure `TRUST_PROXY_HOPS` for the actual topology.

## External services

| Feature | Configuration |
|---|---|
| AI writing and moderation | Server `GROQ_API_KEY`, optional `GROQ_CHAT_MODEL` and `GROQ_MODERATION_MODEL` |
| Portrait, cover and photo uploads | Groq vision and Cloudinary settings, optional `GROQ_VISION_MODEL`. Existing images remain available. |
| Google Sign-In | Android OAuth client for the package and signing fingerprint. Set the server `GOOGLE_CLIENT_ID` and the app `EXPO_PUBLIC_GOOGLE_CLIENT_ID` to the same Web OAuth client ID. |
| Password reset | Server `RESEND_API_KEY` and a verified `PASSWORD_RESET_FROM` |
| Push notifications | Firebase Android project and `GOOGLE_SERVICES_JSON` file path during the native build. Set `EXPO_PUBLIC_EAS_PROJECT_ID` and configure FCM V1 credentials in EAS. |
| Google Play purchases | Play Console subscription with a single recurring base plan, an authorized Android Publisher service account, and the server `GOOGLE_PLAY_*` variables. Test on a Play internal track using license testers. New image-credit purchases are paused while image generation is unavailable. |
| Moderation | `STORYVERSE_MODERATORS` contains comma-separated email addresses for moderators with verified Google Sign-In accounts. |

API credentials belong in the server environment. The mobile public values are OAuth client identifiers, an Expo project ID, and the API address.

In **Profile → API Keys**, signed-in users can save and switch their own Groq keys. The API encrypts keys in MongoDB and returns only a label, the last four characters, StoryVerse request counts, and the latest provider rate-limit snapshot. **Check provider limits** sends one small request using the chosen key and counts toward Groq usage. Previously saved keys can be replaced from the same screen. API key management uses HTTPS outside local loopback development. Set a stable `AI_KEY_ENCRYPTION_SECRET` of at least 32 bytes before enabling this feature in production. The local default derives its encryption key from `JWT_SECRET`. Changing the effective encryption secret requires users to enter their keys again.

For shared server keys, save `GROQ_API_KEY` in `backend/.env`. Separate keys with `||`. StoryVerse tries the keys in file order when Groq rejects a key or reports a rate limit. The API rereads the file on the next AI request. In development builds, **Profile → API Keys** automatically lists each masked server key while the screen is open. A value supplied in the backend process environment takes precedence over the file.

Save multiple personal keys in **Profile → API Keys** and tap **Use first** to set your preferred key. The API uses the remaining saved Groq keys as backups when Groq rejects the preferred key or reports a rate limit. A limit check targets the key selected for that check. Shared Groq organization limits can apply to multiple keys. The **Use server keys only** control switches to the backend's configured keys. Image generation is unavailable on this Groq configuration.

## Local LoRA v1

With the v1 adapter and training Python environment in place, run
`npm run ai:local` on the computer hosting the API. You can also start it
with the API and Android app using `npm start -- --local-ai`. In StoryVerse,
choose **AI model → Local LoRA v1** before starting a session or in its
**Setup** tab. Groq remains the default. The same session can switch between
providers and keeps its selected reply length.

Local LoRA v1 handles Story and Roleplay text turns on the API host. It
uses the current story and character profiles, recent turns, retrieved
memories, and journal. It applies the content policy in its generation
prompt. Groq sessions provide separate input moderation, image turns, and
automatic chapter summaries. Story and character drafting still use Groq.
The local model was fine-tuned on roleplay examples and may miss facts or
repeat itself, particularly in long replies. See [training and local
inference](training/README.md) for the model files and verification commands.

## Checks

```powershell
npm run typecheck
$env:STORYVERSE_TEST_MONGO='mongodb://127.0.0.1:27017/storyverse_test'
npm test -w backend
npm exec --workspace mobile -- expo export --platform android
```

The integration test uses MongoDB and test-only provider fixtures. It verifies NDJSON replies, mode switching, reload and persistence, private-story access, refresh rotation, memory deletion, public discovery, blocking, and idempotent image-credit fulfillment. The test uses distinct accounts and removes them afterward.

## Android packaging

For use away from the development PC, deploy the root `Dockerfile` as an HTTPS web service and connect it to a hosted MongoDB database. Supply `MONGODB_URI`, a strong `JWT_SECRET`, and `GROQ_API_KEY` through the host's secret settings. Set the container port to 4000 unless the platform supplies `PORT`, and configure `TRUST_PROXY_HOPS` for the host's reverse proxy. Configure the host's health check to use `/health`.

Once the API is reachable, set `EXPO_PUBLIC_API_URL` to its public HTTPS address ending in `/api` in the EAS production environment. Run `npx eas-cli build --platform android --profile standalone` from `mobile` to produce an installable APK. Both the standalone APK and production AAB require this HTTPS URL. The existing USB and emulator builds are local previews.

The `preview` and `production` EAS profiles target an APK and AAB respectively. Link `mobile` to your Expo project and supply the API URL, build credentials, and optional service configuration in the corresponding EAS environments.

```powershell
Set-Location mobile
npx eas-cli build --platform android --profile preview
npx eas-cli build --platform android --profile production
```

For a local preview, generate the native project with `APP_VARIANT=development` and build `:app:assembleRelease` with the Android SDK. The Expo-generated local release variant uses a debug certificate. The production EAS profile needs the intended Play upload key and hosted API settings.

## Documentation

- [Architecture](docs/architecture.md)
- [Database](docs/database.md)
- [REST API](docs/api.md)
- [Content policy](docs/content-policy.md)

