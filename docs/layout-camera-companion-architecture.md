# Layout Camera Companion — architecture decision

Status: proposed implementation baseline  
Branch: feat/layout-camera-companion-app  
Related work: PR #261 (guided capture workflow), PR #263 (read-only DOM probe)

## Product contract

The Layout Camera is an installed companion application, not a route or modal inside the Blogger SEO Intelligence website and not a Chrome extension.

The application must:
- open as its own app/window;
- display the authorized live browser/screen content as the camera viewfinder, not a simulated image or decorative background;
- keep the browser usable while the camera controls remain available;
- show exactly one mission instruction at a time, anchored to the lower-left of the viewfinder;
- provide a shutter button, zoom in/out, a close (X) control, and a clear capture/mission status;
- support manual capture and, only after real compatibility tests, an automatic mode;
- accept as many complementary still images as needed for a large Gadget; there is no arbitrary six- or seven-image cap;
- require the user's 'finished capturing this area' confirmation, then run coverage/readability/mission validation;
- never advance merely because the user checked the confirmation box;
- preserve approved images and session progress if the user closes early;
- close after all missions pass validation and return the user to the platform's third window (the visual report);
- never edit, save, publish, install, activate, deactivate, move, or remove Blogger Gadgets.

Still-image capture is the initial product scope. Video recording is explicitly out of scope for the first release.

## Architecture baseline

Use a Tauri 2 application shell as the candidate shared UI/runtime, with platform-specific capture/window adapters. Do not treat the existing #guidedLayoutCapture full-screen section as the native companion app.

### Desktop (Windows/macOS/Linux)
- Native app window owns the camera controls and session lifecycle.
- A dedicated capture adapter obtains a user-authorized screen/window/display source.
- A separate compact/always-on-top control surface may be used where supported; the browser must remain interactive.
- The app may request focus return to the platform only after the session is durably handed off.
- Screen capture and always-on-top capabilities must be tested per operating system/window manager.

### Android tablet
- Use Android's MediaProjection consent flow for screen capture. The operating system can revoke the token; handle revocation as a recoverable pause.
- A native Android adapter is required for any floating overlay/window behavior. Do not assume the desktop always-on-top API maps to Android.
- Request any special overlay permission only when the user activates the floating-camera experience, explain why, and provide a non-overlay fallback if denied.
- Test capture behavior with the camera overlay visible; avoid capturing the overlay recursively or claiming a clean browser-only image until proven.
- Target landscape/tablet layout. Phone support is not a release acceptance criterion.

### Shared session protocol
- The platform creates a short-lived capture session bound to the selected blog and validated theme architecture.
- The companion app receives only the session ID, mission instructions, and narrowly scoped upload and visual-validation credentials.
- Capture uploads are bound to the active session and mission; do not send Blogger cookies, OAuth tokens, or unrelated page data to the companion.
- The app reports capture metadata and validation state; the platform owns the final report and AI interpretation.
- Closing early persists local pending state and approved captures; completion handoff is idempotent.

## Mission state machine

1. pending: mission has not started.
2. capturing: one or more images have been added.
3. validating: user explicitly confirms they finished the area; the system checks the image set.
4. needs_more_captures: coverage/readability/mission match is insufficient; stay on the same mission and explain what is missing.
5. approved: the validator confirms coverage and readability; only now advance.
6. Session complete: all missions are approved; hand off to the platform report and close the camera app.

Validation must fail closed. A successful image upload, non-empty file, or user checkbox alone is not proof that a Gadget was fully captured. Until an authorized vision provider is configured and tested, semantic coverage validation remains unavailable; technical checks must be labelled as technical checks and the app must not claim AI visual approval.

The first implementation of this state machine is in src/layout-camera-session.js. The OpenAI Responses API adapter is in src/layout-camera-vision.js and uses strict JSON Schema output. It sends the full mission image set as WebP data URLs, requires a per-image assessment, caches a mission result until new evidence is uploaded, and fails closed on provider errors, refusals, incomplete responses, unreadable images, or missing coverage. The adapter requires OPENAI_API_KEY; The default is the lower-cost image-capable gpt-6-luna model; LAYOUT_CAMERA_VISION_MODEL can override it. Migration 045 stores private per-mission validation results. API calls can incur usage charges, and screenshots are transmitted to OpenAI for analysis only after the user confirms the mission and the provider key is configured. Tests use mocked HTTP responses and do not make paid API calls.

## Release gates

- Unit tests for mission state transitions and unlimited complementary captures.
- Desktop screen-capture test on supported operating systems.
- Android tablet MediaProjection and overlay test on a real supported tablet.
- Verify the overlay does not block browser interaction and does not appear in saved screenshots unless intentionally requested.
- Verify close-X recovery, session resume, duplicate handling, upload integrity, and idempotent return to the platform.
- Verify the platform opens the third-window report with the correct images attached to the corresponding findings.
- Apply migrations 042, 043, 044 and 045 only through the separately approved production migration process; never run them as part of this PR.
- Configure OPENAI_API_KEY and verify provider billing/usage with explicit user approval before enabling live visual analysis.
- Automatic Gadget interaction stays disabled until DOM selectors, state changes, safe stop behavior, and capture sequencing are tested against a real Blogger test blog.
- No production deployment, Blogger write, database migration, or merge is part of this branch.

## Platform references

- Tauri window always-on-top API: https://v2.tauri.app/reference/javascript/api/namespacewebviewwindow/
- Tauri mobile plugin development and permissions: https://v2.tauri.app/develop/plugins/develop-mobile/
- Android MediaProjection user-consent model: https://developer.android.com/media/platform/av-capture
