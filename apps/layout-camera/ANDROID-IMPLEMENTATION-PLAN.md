# Android implementation plan — Layout Camera

This branch is an isolated Android test foundation. It does not change the desktop capture path or enable Android distribution.

## Required implementation sequence

1. Generate and commit the Tauri v2 Android project under `src-tauri/gen/android` using the official Tauri CLI and Android SDK/NDK.
2. Add a native Kotlin capture adapter using Android `MediaProjection`, requested only after an explicit user tap and the system consent dialog.
3. Run capture in a foreground service with the required persistent notification and lifecycle handling for the supported Android API levels.
4. Expose narrow start, pause, resume, stop, and frame-acquisition operations to the Tauri frontend; never silently resume capture after process recreation.
5. Keep desktop `getDisplayMedia` behavior unchanged. Select the Android adapter only on Android and fail closed if native capture is unavailable.
6. Preserve the existing mission, remote pause/stop, WebP validation, local persistence, and upload authorization checks.
7. Add Android CI build/test jobs and run device tests on the Samsung Galaxy A10 before considering test APK distribution.

## Safety and release gates

- No accessibility-service, overlay, input automation, or background screen capture permissions.
- Android's system consent prompt is mandatory for every new MediaProjection session.
- Pause/stop must release the projection and foreground service; resume requires a fresh explicit user action.
- Do not publish or distribute an APK until signing, hash verification, clean install/update tests, and real-device capture tests pass.
- Computer and tablet support remains part of the permanent product; this Android path is an additional test target only.

## CI setup note

The Android SDK setup action defaults to installing the retired `tools` package. The workflow now sets its `packages` input to an empty string, then installs current SDK components explicitly with `sdkmanager` in the next step. The corrected workflow revision is committed; scaffold generation must still pass before native implementation begins.


### CI bootstrap adjustment

The scaffold workflow installs the Tauri v2 CLI through the official `@tauri-apps/cli` npm package rather than compiling the Rust CLI from source with `cargo install`. This avoids a long native CLI compilation in the Android setup job. The Android SDK and Rust Android target remain configured separately; project generation runs with `npx tauri android init --ci`.
