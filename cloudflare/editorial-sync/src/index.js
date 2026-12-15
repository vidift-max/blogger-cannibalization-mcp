const SERVICE_NAME = "blogger-editorial-catalog-sync";
const ALLOWED_HOST = "blogger-cannibalization-ai.onrender.com";
const ALLOWED_PATH = "/internal/editorial-sync";
const AUTO_APPLY_PATH = "/internal/auto-apply-due";
const DAILY_SYNC_CRON = "17 8 * * *";

export function validateSyncUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") throw new Error("EDITORIAL_SYNC_URL is not configured");
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("EDITORIAL_SYNC_URL is invalid"); }
  if (url.protocol !== "https:" || url.hostname !== ALLOWED_HOST || url.port !== "" ||
      url.username !== "" || url.password !== "" || url.pathname !== ALLOWED_PATH ||
      url.search !== "" || url.hash !== "") throw new Error("EDITORIAL_SYNC_URL is not an approved HTTPS endpoint");
  return url.toString();
}
function isConfigured(env) {
  try { validateSyncUrl(env.EDITORIAL_SYNC_URL); return typeof env.EDITORIAL_SYNC_TOKEN === "string" && env.EDITORIAL_SYNC_TOKEN.trim().length > 0; }
  catch { return false; }
}
async function postInternal(path, env, fetchImpl) {
  const url = new URL(validateSyncUrl(env.EDITORIAL_SYNC_URL));
  url.pathname = path;
  const token = typeof env.EDITORIAL_SYNC_TOKEN === "string" ? env.EDITORIAL_SYNC_TOKEN.trim() : "";
  if (!token) throw new Error("EDITORIAL_SYNC_TOKEN is not configured");
  const response = await fetchImpl(url.toString(), {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: "{}", redirect: "manual", signal: AbortSignal.timeout(12 * 60_000)
  });
  if (!response.ok) throw new Error(`Internal endpoint returned HTTP ${response.status}`);
  return { status: response.status };
}
export async function runEditorialSync(env, fetchImpl = fetch) { return postInternal(ALLOWED_PATH, env, fetchImpl); }
export async function runAutoApply(env, fetchImpl = fetch) { return postInternal(AUTO_APPLY_PATH, env, fetchImpl); }
function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/healthz")) {
      const configured = isConfigured(env);
      return jsonResponse({ ok: configured, service: SERVICE_NAME, configured }, configured ? 200 : 503);
    }
    if (request.method === "GET" && url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204, headers: { "Cache-Control": "public, max-age=86400" } });
    }
    return jsonResponse({ error: "not_found" }, 404);
  },
  scheduled(controller, env, ctx) {
    const cron = controller.cron ?? null;
    const tasks = [
      runAutoApply(env).then(result => {
        console.log(JSON.stringify({ event: "auto_apply_processor_completed", cron, status: result.status }));
      }).catch(error => {
        console.error(JSON.stringify({ event: "auto_apply_processor_failed", cron, error: error?.message || "auto_apply_failed" }));
      })
    ];

    // Keep the daily catalog sync independent: an auto-apply failure must not
    // prevent the separately scheduled editorial catalog refresh from running.
    if (cron === DAILY_SYNC_CRON) {
      const startedAt = Date.now();
      tasks.push(
        runEditorialSync(env).then(result => {
          console.log(JSON.stringify({ event: "editorial_catalog_sync_completed", cron, status: result.status, durationMs: Date.now() - startedAt }));
        }).catch(error => {
          console.error(JSON.stringify({ event: "editorial_catalog_sync_failed", cron, error: error?.message || "editorial_sync_failed", durationMs: Date.now() - startedAt }));
        })
      );
    }

    ctx.waitUntil(Promise.all(tasks));
  }
};
