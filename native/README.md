# Pump Power — Native Desktop & Mobile Branch

Separate native branch. The frozen, verified web app (`../client`, `../server`)
is **not modified** by this branch; the native apps reuse its React client and
its exact server action contract.

## Framework choice: Tauri 2

One Rust shell + the existing React/TypeScript client produces all four
targets — Windows (MSI + NSIS EXE), macOS (APP + DMG), Android (APK + AAB),
iOS (buildable app / IPA with signing). Chosen over Flutter (would rewrite
60 modules), Capacitor (mobile only, second desktop stack needed) and
Electron (desktop only, ~150 MB). Tauri uses the OS webview, so packages are
small and the UI is byte-identical to the verified web app.

This is not a browser shortcut: the shell adds genuine OS integration —
local SQLite database, native file save/open dialogs, OS notifications,
system print dialog, app-private settings/token store, offline queue with
idempotent sync (`src/offline-db.ts`, `src/sync.ts`, `src/bridge.ts`).

## Honest build status (2026-12-28)

| Platform | Package | Status |
|---|---|---|
| Windows | MSI + NSIS EXE | Source + CI complete — **awaiting platform compilation** (no Windows/Rust toolchain in the build environment used) |
| macOS | APP + DMG | Source + CI complete — **awaiting platform compilation**; distribution also needs Apple Developer ID signing/notarization |
| Android | APK + AAB | Source + CI complete — **awaiting platform compilation** (no JDK/Android SDK/NDK here); Play Store needs release keystore |
| iOS | App / IPA | Source + CI complete — **awaiting platform compilation**; IPA/TestFlight/App Store blocked on Apple Developer account, certificate + provisioning profile |

Nothing above is claimed built or tested on-device. The sync engine is
unit-tested (`tests/sync.test.ts`, run with `bun test`). The web app remains
the delivered, verified product; the Install App shortcut works today.

## How to produce the actual packages

Option A — CI (recommended, no local toolchains): push this repo to GitHub,
run the **Build Pump Power native apps** workflow
(`.github/workflows/build-native.yml`) or push a `native-v*` tag. Each job
runs on the correct OS runner and uploads the installable packages as
artifacts. Signing secrets are optional for installable unsigned packages;
add them for store-ready signed builds (names are in the workflow).

Option B — local: install Rust + Node, then per platform:
- Windows: `npm install && npx tauri build --bundles msi,nsis`
- macOS: `npm install && npx tauri build --bundles app,dmg`
- Android: JDK 17 + Android SDK/NDK, `npx tauri android init && npx tauri android build --apk --aab`
- iOS: macOS + Xcode, `npx tauri ios init && npx tauri ios build`

Icons: generate once from a 1024×1024 PNG with `npx tauri icon icon.png`
(writes `src-tauri/icons/` for all platforms).

## Backend / auth / sync (read before first launch)

The native apps call the same actions as the web app
(`saveRecord`, `listRecords`, login, …) over HTTPS. That requires the Pump
Power backend hosted at a public HTTPS URL with token auth — the Muse Space
runtime endpoint is session-bound to the Space and is not a public API for
native clients. On first launch the app asks for the server URL (stored in
the app-private store, never baked into the binary); login uses the existing
owner/employee accounts and the session token is kept in the same store.
Apply `patches/api-endpoint.patch` in the native checkout so the reused
client uses that endpoint. Until a hosted backend exists, native apps run
offline against local SQLite and queue entries for sync — they do not fake
a connection.

Offline behaviour: entries save to local SQLite immediately, queue with a
stable idempotency key, and replay FIFO on reconnect; the server's unique
idempotency index prevents duplicates and version checks surface edit
conflicts instead of overwriting (same rules as web, unit-tested here).

## Acceptance test per platform (after compilation)

Install package → first-launch server URL → owner login → dashboard →
meter/cash/credit entry → airplane-mode entry → reconnect sync (no
duplicate) → export file via native dialog → print report → notification →
backup export + restore → employee login RBAC check. Record results per
platform before calling any package "tested".
