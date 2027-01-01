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

Validation must fail closed. A successful image upload, non-empty file, or user checkbox alone is not proof that a Gadget was fully captured. A free on-device technical preflight may flag dark or nearly uniform screenshots, but semantic coverage validation remains unavailable until a local visual validator is integrated and tested; the app must not claim AI visual approval or advance to the next mission.

The first implementation of the mission state machine is in src/layout-camera-session.js. A legacy OpenAI Responses API adapter remains in src/layout-camera-vision.js for reference, but it is disabled and must not be called by the companion. The companion stops after securely uploading confirmed captures and explicitly reports that free local visual validation is not yet integrated. No paid API call or screenshot transfer to an external AI provider is part of this flow. Migration 045 stores private per-mission validation results for a future approved provider.

## Release gates

- Unit tests for mission state transitions and unlimited complementary captures.
- Desktop screen-capture test on supported operating systems.
- Android tablet MediaProjection and overlay test on a real supported tablet.
- Verify the overlay does not block browser interaction and does not appear in saved screenshots unless intentionally requested.
- Verify close-X recovery, session resume, duplicate handling, upload integrity, and idempotent return to the platform.
- Verify the platform opens the third-window report with the correct images attached to the corresponding findings.
- Apply migrations 041, 042, 043, 044, 045 and 046 only through the separately approved production migration process; never run them as part of this PR.
- Configure OPENAI_API_KEY and verify provider billing/usage with explicit user approval before enabling live visual analysis.
- Automatic Gadget interaction stays disabled until DOM selectors, state changes, safe stop behavior, and capture sequencing are tested against a real Blogger test blog.
- No production deployment, Blogger write, database migration, or merge is part of this branch.

## Agent contract\n\nThe dedicated scope, generated mission prompt, proposed MCP command set, command safety limits, and implementation gates are specified in [docs/layout-inspection-agent.md](./layout-inspection-agent.md). The agent runtime and browser-control bridge are not implemented yet.\n\n## Platform references

- Tauri window always-on-top API: https://v2.tauri.app/reference/javascript/api/namespacewebviewwindow/
- Tauri mobile plugin development and permissions: https://v2.tauri.app/develop/plugins/develop-mobile/
- Android MediaProjection user-consent model: https://developer.android.com/media/platform/av-capture


## Troca segura do vínculo com o aplicativo

- A plataforma cria um código aleatório de uso único, armazena somente seu hash e limita a validade do código a 2 minutos.
- O deep link contém apenas esse código e os identificadores do blog/inspeção; nunca contém o token bearer de captura.
- O aplicativo nativo troca o código por HTTPS, sem seguir redirecionamentos, e confere se a autorização corresponde ao mesmo blog, rodada e fingerprint.
- O servidor marca a troca atomicamente; um código expirado, revogado ou já utilizado não pode ser trocado novamente.
- O token bearer permanece somente em memória no processo do aplicativo. Ao reiniciar o app, é necessário iniciar um novo handoff.
- A migração 043 é necessária antes de ativar esse fluxo em qualquer ambiente. O banco também impõe a ordem dos prazos e a consistência entre `exchanged_at` e `token_hash`; estados incompatíveis são recusados por constraints.

## Controle remoto do companion

Migration 046 adds a per-user/blog/run control record with monotonic revision and terminal `stopped` state. The authenticated owner endpoint accepts `resume`, `pause`, and `stop`; the companion polls the scoped state over HTTPS. A remote pause stops local screen capture and preserves the mission. Resume never silently restarts screen capture: the user must grant screen access again. Stop blocks upload/mission routes while allowing the app to read the terminal state once it polls. The owner-facing platform buttons and the OAuth-scoped MCP tools `pause_selected_blog_layout_inspection`, `resume_selected_blog_layout_inspection`, and `stop_selected_blog_layout_inspection` issue these commands. The MCP controls require the separate `editorial:layout:control` scope and never operate Blogger UI or mutate blog content; `editorial:catalog:read` remains status-only. An autonomous browser observation/execution bridge remains a separate implementation task. Migration 046 is not applied by this PR.
