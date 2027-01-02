#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::multipart::{Form, Part};
use serde_json::Value;
use std::io::Read;
use std::sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}};
use std::thread;
use std::time::{Duration, Instant};
use tiny_http::{Header, Method, Response, Server, StatusCode};
use uuid::Uuid;

const CAPTURE_UPLOAD_URL: &str =
    "https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures";
const CAPTURE_VALIDATION_URL: &str =
    "https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures/companion-validation";

const COMPANION_OBSERVATION_URL: &str =
    "https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures/companion-observation";

const COMPANION_HANDOFF_EXCHANGE_URL: &str =
    "https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures/companion-exchange";

#[tauri::command]
async fn exchange_companion_handoff_code(
    code: String,
    blog_id: String,
    capture_run_id: String,
    architecture_fingerprint: String,
) -> Result<String, String> {
    if !(40..=64).contains(&code.len())
        || !code.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        || blog_id.is_empty()
        || !blog_id.bytes().all(|byte| byte.is_ascii_digit())
        || capture_run_id.len() != 36
        || architecture_fingerprint.len() != 64
        || !architecture_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("O código de conexão não passou pela validação local.".into());
    }
    let body = serde_json::to_vec(&serde_json::json!({ "code": code }))
        .map_err(|_| "Não foi possível preparar a troca segura do código.".to_string())?;
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .post(COMPANION_HANDOFF_EXCHANGE_URL)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "Não foi possível trocar o código com a plataforma.".to_string())?;
    let status = response.status();
    let body = response.text().await
        .map_err(|_| "A plataforma não devolveu uma resposta legível.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("A plataforma respondeu com HTTP {} sem JSON válido.", status.as_u16()))?;
    if !status.is_success() {
        let reason = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_handoff_exchange_failed");
        return Err(format!("A conexão foi recusada (HTTP {}): {}", status.as_u16(), reason));
    }
    if parsed.get("blogId").and_then(Value::as_str) != Some(blog_id.as_str())
        || parsed.get("captureRunId").and_then(Value::as_str) != Some(capture_run_id.as_str())
        || parsed.get("architectureFingerprint").and_then(Value::as_str) != Some(architecture_fingerprint.as_str())
    {
        return Err("A autorização recebida não corresponde a este blog e inspeção.".into());
    }
    let token = parsed.get("token").and_then(Value::as_str)
        .ok_or_else(|| "A plataforma não devolveu a autorização do aplicativo.".to_string())?;
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("A autorização recebida é inválida.".into());
    }
    Ok(token.to_string())
}

#[tauri::command]
async fn fetch_companion_missions(
    token: String,
    blog_id: String,
    capture_run_id: String,
    architecture_fingerprint: String,
) -> Result<Value, String> {
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        || blog_id.is_empty()
        || !blog_id.bytes().all(|byte| byte.is_ascii_digit())
        || capture_run_id.len() != 36
        || architecture_fingerprint.len() != 64
        || !architecture_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("A solicitação de missões não passou pela validação local.".into());
    }
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .get("https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures/companion-missions")
        .query(&[
            ("blogId", blog_id.as_str()),
            ("captureRunId", capture_run_id.as_str()),
            ("architectureFingerprint", architecture_fingerprint.as_str()),
        ])
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Não foi possível recuperar as missões da plataforma.".to_string())?;
    let status = response.status();
    let body = response.text().await
        .map_err(|_| "A plataforma não devolveu uma resposta legível.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("A plataforma respondeu com HTTP {} sem JSON válido.", status.as_u16()))?;
    if !status.is_success() {
        let code = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_missions_unavailable");
        return Err(format!("Não foi possível receber as missões (HTTP {}): {}", status.as_u16(), code));
    }
    Ok(parsed)
}

#[tauri::command]
async fn poll_companion_control(token: String) -> Result<Value, String> {
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("A autorização temporária do aplicativo é inválida.".into());
    }
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .get("https://blogger-cannibalization-ai.onrender.com/api/editorial/media/guided-captures/companion-control")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Não foi possível consultar o estado remoto de controle.".to_string())?;
    let status = response.status();
    let body = response.text().await
        .map_err(|_| "A plataforma não devolveu o estado remoto.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("A plataforma respondeu com HTTP {} sem JSON válido.", status.as_u16()))?;
    if !status.is_success() {
        let code = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_control_unavailable");
        return Err(format!("Controle remoto indisponível (HTTP {}): {}", status.as_u16(), code));
    }
    match parsed.get("state").and_then(Value::as_str) {
        Some("running") | Some("paused") | Some("stopped") => Ok(parsed),
        _ => Err("A plataforma devolveu um estado remoto desconhecido.".into())
    }
}

#[tauri::command]
async fn upload_companion_capture(
    token: String,
    blog_id: String,
    capture_run_id: String,
    mission_id: String,
    mission_title: String,
    order: u16,
    architecture_fingerprint: String,
    image_base64: String,
) -> Result<Value, String> {
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("A autorização temporária do aplicativo é inválida.".into());
    }
    if blog_id.is_empty()
        || !blog_id.bytes().all(|byte| byte.is_ascii_digit())
        || capture_run_id.len() != 36
        || architecture_fingerprint.len() != 64
        || !architecture_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
        || mission_id.is_empty()
        || mission_id.len() > 120
        || !mission_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        || mission_title.trim().is_empty()
        || mission_title.len() > 180
        || order == 0
    {
        return Err("Os dados da missão não passaram pela validação local.".into());
    }
    if image_base64.len() > 7 * 1024 * 1024 {
        return Err("A imagem ultrapassa o limite de envio do aplicativo.".into());
    }
    let image = BASE64
        .decode(image_base64.as_bytes())
        .map_err(|_| "A imagem não pôde ser decodificada.".to_string())?;
    if image.is_empty()
        || image.len() > 5 * 1024 * 1024
        || image.len() < 12
        || &image[0..4] != b"RIFF"
        || &image[8..12] != b"WEBP"
    {
        return Err("O arquivo não é uma imagem WebP válida ou ultrapassa 5 MB.".into());
    }

    let file = Part::bytes(image)
        .file_name("layout-capture.webp")
        .mime_str("image/webp")
        .map_err(|_| "Não foi possível preparar a imagem.".to_string())?;
    let form = Form::new()
        .text("blogId", blog_id)
        .text("captureRunId", capture_run_id)
        .text("missionId", mission_id)
        .text("missionTitle", mission_title)
        .text("order", order.to_string())
        .text("architectureFingerprint", architecture_fingerprint)
        .text("evidence", "{}")
        .part("file", file);

    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .post(CAPTURE_UPLOAD_URL)
        .bearer_auth(token)
        .multipart(form)
        .send()
        .await
        .map_err(|_| "Falha de conexão ao enviar a captura. A cópia local foi preservada.".to_string())?;

    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|_| "O servidor não devolveu uma confirmação legível.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("O servidor respondeu com HTTP {} sem confirmação JSON.", status.as_u16()))?;
    if !status.is_success() {
        let code = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_upload_failed");
        return Err(format!("Envio recusado pelo servidor (HTTP {}): {}", status.as_u16(), code));
    }
    Ok(parsed)
}

#[tauri::command]
async fn upload_companion_observation(
    token: String,
    blog_id: String,
    capture_run_id: String,
    architecture_fingerprint: String,
    observation: Value,
) -> Result<Value, String> {
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        || blog_id.is_empty()
        || !blog_id.bytes().all(|byte| byte.is_ascii_digit())
        || capture_run_id.len() != 36
        || architecture_fingerprint.len() != 64
        || !architecture_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("A autorização ou o vínculo da inspeção é inválido.".into());
    }
    if observation.get("format").and_then(Value::as_str) != Some("blogger-layout-dom-inventory")
        || observation.get("version").and_then(Value::as_u64) != Some(1)
        || observation.pointer("/page/origin").and_then(Value::as_str) != Some("https://www.blogger.com")
        || !matches!(observation.pointer("/page/path").and_then(Value::as_str),
            Some("/blog/layout") | Some("/blog/layout/[blog-id-redacted]"))
        || observation.get("nodes").and_then(Value::as_array).map_or(true, |nodes| nodes.len() > 300)
    {
        return Err("O arquivo não contém um inventário de Layout válido.".into());
    }
    let body = serde_json::to_vec(&observation)
        .map_err(|_| "Não foi possível preparar o inventário.".to_string())?;
    if body.len() > 96 * 1024 {
        return Err("O inventário ultrapassa o tamanho permitido.".into());
    }
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .post(COMPANION_OBSERVATION_URL)
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "Não foi possível enviar o inventário. O arquivo local foi preservado.".to_string())?;
    let status = response.status();
    let body = response.text().await
        .map_err(|_| "A plataforma não devolveu uma confirmação legível.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("A plataforma respondeu com HTTP {} sem JSON válido.", status.as_u16()))?;
    if !status.is_success() {
        let code = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_observation_failed");
        return Err(format!("Envio recusado (HTTP {}): {}", status.as_u16(), code));
    }
    Ok(parsed)
}

#[tauri::command]
async fn validate_companion_mission(
    token: String,
    mission_id: String,
) -> Result<Value, String> {
    if !(40..=64).contains(&token.len())
        || !token.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
        || mission_id.is_empty()
        || mission_id.len() > 120
        || !mission_id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err("A solicitação de validação não passou pela validação local.".into());
    }
    let body = serde_json::to_vec(&serde_json::json!({ "missionId": mission_id }))
        .map_err(|_| "Não foi possível preparar a solicitação de validação.".to_string())?;
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(210))
        .build()
        .map_err(|_| "Não foi possível iniciar a conexão segura.".to_string())?
        .post(CAPTURE_VALIDATION_URL)
        .bearer_auth(token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "A validação visual não respondeu. As capturas locais foram preservadas.".to_string())?;
    let status = response.status();
    let body = response.text().await
        .map_err(|_| "A plataforma não devolveu um resultado legível.".to_string())?;
    let parsed: Value = serde_json::from_str(&body)
        .map_err(|_| format!("A plataforma respondeu com HTTP {} sem JSON válido.", status.as_u16()))?;
    if !status.is_success() {
        let code = parsed.get("error").and_then(Value::as_str).unwrap_or("guided_capture_validation_failed");
        return Err(format!("A validação visual não foi concluída (HTTP {}): {}", status.as_u16(), code));
    }
    Ok(parsed)
}


const COMPANION_LOCAL_BRIDGE_ADDRESS: &str = "127.0.0.1:43127";
const COMPANION_LOCAL_BRIDGE_MAX_BYTES: usize = 96 * 1024;

#[derive(Clone)]
struct CompanionBridgeContext {
    token: String,
    blog_id: String,
    capture_run_id: String,
    architecture_fingerprint: String,
}

#[derive(Clone)]
struct CompanionExtensionPairing {
    extension_id: String,
    nonce: String,
    local_token: Option<String>,
    approved: bool,
    created_at: Instant,
    approved_at: Option<Instant>,
    nonce_consumed: bool,
}

#[derive(Default)]
struct CompanionBridgeInner {
    context: Option<CompanionBridgeContext>,
    pairing: Option<CompanionExtensionPairing>,
}

#[derive(Clone, Default)]
struct CompanionBridgeState {
    inner: Arc<Mutex<CompanionBridgeInner>>,
    server_started: Arc<AtomicBool>,
}

fn valid_extension_id(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| (b'a'..=b'p').contains(&byte))
}

fn valid_pairing_nonce(value: &str) -> bool {
    value.len() == 43 && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn valid_companion_token(value: &str) -> bool {
    (40..=64).contains(&value.len())
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

fn companion_pairing_is_active(pairing: &CompanionExtensionPairing) -> bool {
    if pairing.approved {
        pairing.approved_at.is_some_and(|approved_at| approved_at.elapsed() <= Duration::from_secs(15 * 60))
    } else {
        pairing.created_at.elapsed() <= Duration::from_secs(2 * 60)
    }
}

fn bridge_extension_id_from_origin(origin: &str) -> Option<&str> {
    let id = origin.strip_prefix("chrome-extension://")?;
    if valid_extension_id(id) { Some(id) } else { None }
}

fn companion_pairing_allows_path(pairing: &CompanionExtensionPairing, extension_id: &str, path: &str) -> bool {
    pairing.extension_id == extension_id
        && (companion_pairing_is_active(pairing) || path == "/disconnect")
}

fn bridge_host_is_loopback(host: &str) -> bool {
    host.eq_ignore_ascii_case(COMPANION_LOCAL_BRIDGE_ADDRESS)
}

fn bridge_response(request: tiny_http::Request, status: u16, body: String, origin: Option<&str>) {
    let mut response = Response::from_string(body).with_status_code(StatusCode(status));
    if let Some(origin) = origin {
        response.add_header(Header::from_bytes("Access-Control-Allow-Origin", origin).unwrap());
        response.add_header(Header::from_bytes("Access-Control-Allow-Methods", "POST, OPTIONS").unwrap());
        response.add_header(Header::from_bytes("Access-Control-Allow-Headers", "Authorization, Content-Type").unwrap());
        response.add_header(Header::from_bytes("Access-Control-Max-Age", "60").unwrap());
        response.add_header(Header::from_bytes("Vary", "Origin").unwrap());
    }
    response.add_header(Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap());
    let _ = request.respond(response);
}

fn start_companion_bridge_server(state: &CompanionBridgeState) -> Result<(), String> {
    if state.server_started.load(Ordering::Acquire) {
        return Ok(());
    }
    let server = Server::http(COMPANION_LOCAL_BRIDGE_ADDRESS)
        .map_err(|_| "Não foi possível iniciar a ponte local do Companion. A porta pode estar ocupada.".to_string())?;
    if state.server_started.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    let inner = state.inner.clone();
    let started = state.server_started.clone();
    thread::spawn(move || {
        loop {
            match server.recv_timeout(Duration::from_millis(500)) {
                Ok(Some(request)) => handle_companion_bridge_request(request, &inner),
                Ok(None) => {},
                Err(_) => {
                    started.store(false, Ordering::Release);
                    break;
                }
            }
        }
    });
    Ok(())
}

fn handle_companion_bridge_request(mut request: tiny_http::Request, inner: &Arc<Mutex<CompanionBridgeInner>>) {
    // Reject DNS-rebinding and unexpected Host headers before considering CORS.
    let host = request.headers().iter()
        .find(|header| header.field.equiv("Host"))
        .map(|header| header.value.as_str().to_string());
    if !host.as_deref().is_some_and(bridge_host_is_loopback) {
        bridge_response(request, 403, r#"{"error":"companion_bridge_host_denied"}"#.into(), None);
        return;
    }
    let origin = request.headers().iter()
        .find(|header| header.field.equiv("Origin"))
        .map(|header| header.value.as_str().to_string());
    let extension_id = origin.as_deref().and_then(bridge_extension_id_from_origin);
    let (pairing, context) = match inner.lock() {
        Ok(guard) => (guard.pairing.clone(), guard.context.clone()),
        Err(_) => {
            bridge_response(request, 503, r#"{"error":"companion_bridge_unavailable"}"#.into(), None);
            return;
        }
    };
    let Some(extension_id) = extension_id else {
        bridge_response(request, 403, r#"{"error":"companion_bridge_origin_denied"}"#.into(), None);
        return;
    };
    let path = request.url().split('?').next().unwrap_or_default().to_string();
    let Some(pairing) = pairing.filter(|pairing| companion_pairing_allows_path(pairing, extension_id, &path)) else {
        bridge_response(request, 403, r#"{"error":"companion_bridge_pairing_required"}"#.into(), None);
        return;
    };
    let allowed_origin = origin.as_deref();
    if request.method() == &Method::Options {
        bridge_response(request, 204, String::new(), allowed_origin);
        return;
    }
    if request.method() != &Method::Post {
        bridge_response(request, 405, r#"{"error":"companion_bridge_method_not_allowed"}"#.into(), allowed_origin);
        return;
    }

    let mut body = Vec::new();
    if request.as_reader().take((COMPANION_LOCAL_BRIDGE_MAX_BYTES + 1) as u64).read_to_end(&mut body).is_err()
        || body.len() > COMPANION_LOCAL_BRIDGE_MAX_BYTES
    {
        bridge_response(request, 413, r#"{"error":"companion_bridge_payload_too_large"}"#.into(), allowed_origin);
        return;
    }
    let parsed: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(_) => {
            bridge_response(request, 400, r#"{"error":"companion_bridge_json_invalid"}"#.into(), allowed_origin);
            return;
        }
    };

    if path == "/pair" {
        let nonce = parsed.get("nonce").and_then(Value::as_str).unwrap_or_default();
        if nonce != pairing.nonce {
            bridge_response(request, 403, r#"{"error":"companion_bridge_pairing_nonce_invalid"}"#.into(), allowed_origin);
            return;
        }
        if !pairing.approved {
            bridge_response(request, 202, r#"{"status":"approval_pending"}"#.into(), allowed_origin);
            return;
        }
        if pairing.nonce_consumed {
            bridge_response(request, 403, r#"{"error":"companion_bridge_pairing_nonce_consumed"}"#.into(), allowed_origin);
            return;
        }
        let Some(local_token) = pairing.local_token else {
            bridge_response(request, 503, r#"{"error":"companion_bridge_pairing_unavailable"}"#.into(), allowed_origin);
            return;
        };
        let mut guard = match inner.lock() {
            Ok(guard) => guard,
            Err(_) => {
                bridge_response(request, 503, r#"{"error":"companion_bridge_unavailable"}"#.into(), None);
                return;
            }
        };
        let Some(current) = guard.pairing.as_mut().filter(|current| {
            current.extension_id == extension_id && current.nonce == pairing.nonce &&
            !current.nonce_consumed && companion_pairing_is_active(current)
        }) else {
            bridge_response(request, 403, r#"{"error":"companion_bridge_pairing_nonce_consumed"}"#.into(), allowed_origin);
            return;
        };
        current.nonce_consumed = true;
        drop(guard);
        bridge_response(request, 200, serde_json::json!({"token":local_token}).to_string(), allowed_origin);
        return;
    }

    let authorization = request.headers().iter()
        .find(|header| header.field.equiv("Authorization"))
        .map(|header| header.value.as_str())
        .unwrap_or_default();
    let Some(local_token) = authorization.strip_prefix("Bearer ") else {
        bridge_response(request, 401, r#"{"error":"companion_bridge_token_required"}"#.into(), allowed_origin);
        return;
    };
    if !pairing.approved || pairing.local_token.as_deref() != Some(local_token) {
        bridge_response(request, 401, r#"{"error":"companion_bridge_token_invalid"}"#.into(), allowed_origin);
        return;
    }
    if path == "/disconnect" {
        if let Ok(mut guard) = inner.lock() {
            if guard.pairing.as_ref().is_some_and(|current| {
                current.extension_id == extension_id && current.local_token.as_deref() == Some(local_token)
            }) {
                guard.pairing = None;
            }
        }
        bridge_response(request, 200, r#"{"status":"disconnected"}"#.into(), allowed_origin);
        return;
    }
    if path != "/observation" {
        bridge_response(request, 404, r#"{"error":"companion_bridge_route_not_found"}"#.into(), allowed_origin);
        return;
    }
    let Some(context) = context else {
        bridge_response(request, 409, r#"{"error":"companion_bridge_session_inactive"}"#.into(), allowed_origin);
        return;
    };
    if parsed.get("format").and_then(Value::as_str) != Some("blogger-layout-dom-inventory")
        || parsed.get("version").and_then(Value::as_u64) != Some(1)
        || parsed.pointer("/page/origin").and_then(Value::as_str) != Some("https://www.blogger.com")
        || !matches!(parsed.pointer("/page/path").and_then(Value::as_str),
            Some("/blog/layout") | Some("/blog/layout/[blog-id-redacted]"))
    {
        bridge_response(request, 400, r#"{"error":"companion_bridge_observation_invalid"}"#.into(), allowed_origin);
        return;
    }

    // Revalidate the exact pairing and inspection context after reading the
    // request body. A pairing can be revoked or the handoff replaced while a
    // request is in flight; a stale snapshot must never forward an observation.
    let context_is_current = inner.lock().map(|guard| {
        let same_context = guard.context.as_ref().is_some_and(|current| {
            current.token == context.token
                && current.blog_id == context.blog_id
                && current.capture_run_id == context.capture_run_id
                && current.architecture_fingerprint == context.architecture_fingerprint
        });
        let same_pairing = guard.pairing.as_ref().is_some_and(|current| {
            current.extension_id == pairing.extension_id
                && current.nonce == pairing.nonce
                && current.approved
                && current.local_token.as_deref() == Some(local_token)
                && companion_pairing_is_active(current)
        });
        same_context && same_pairing
    }).unwrap_or(false);
    if !context_is_current {
        bridge_response(request, 409, r#"{"error":"companion_bridge_session_changed"}"#.into(), allowed_origin);
        return;
    }

    let client = match reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
    {
        Ok(client) => client,
        Err(_) => {
            bridge_response(request, 503, r#"{"error":"companion_bridge_transport_unavailable"}"#.into(), allowed_origin);
            return;
        }
    };
    let response = client
        .post(COMPANION_OBSERVATION_URL)
        .bearer_auth(context.token)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send();
    match response {
        Ok(response) => {
            let status = response.status().as_u16();
            let result = response.text().unwrap_or_else(|_| r#"{"error":"companion_bridge_response_unreadable"}"#.into());
            bridge_response(request, status, result, allowed_origin);
        }
        Err(_) => bridge_response(request, 502, r#"{"error":"companion_bridge_upload_failed"}"#.into(), allowed_origin),
    }
}

#[tauri::command]
fn start_companion_local_bridge(state: tauri::State<'_, CompanionBridgeState>) -> Result<(), String> {
    start_companion_bridge_server(&state)
}

#[tauri::command]
fn set_companion_bridge_context(
    token: String,
    blog_id: String,
    capture_run_id: String,
    architecture_fingerprint: String,
    state: tauri::State<'_, CompanionBridgeState>,
) -> Result<(), String> {
    if !valid_companion_token(&token)
        || blog_id.is_empty()
        || !blog_id.bytes().all(|byte| byte.is_ascii_digit())
        || capture_run_id.len() != 36
        || architecture_fingerprint.len() != 64
        || !architecture_fingerprint.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err("O vínculo da sessão local não passou pela validação.".into());
    }
    let mut inner = state.inner.lock().map_err(|_| "A ponte local está indisponível.".to_string())?;
    inner.context = Some(CompanionBridgeContext { token, blog_id, capture_run_id, architecture_fingerprint });
    inner.pairing = None;
    Ok(())
}

#[tauri::command]
fn clear_companion_bridge_context(state: tauri::State<'_, CompanionBridgeState>) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "A ponte local está indisponível.".to_string())?;
    inner.context = None;
    inner.pairing = None;
    Ok(())
}

#[tauri::command]
fn register_companion_extension_pairing(
    extension_id: String,
    nonce: String,
    state: tauri::State<'_, CompanionBridgeState>,
) -> Result<(), String> {
    if !valid_extension_id(&extension_id) || !valid_pairing_nonce(&nonce) {
        return Err("A identificação da extensão não passou pela validação.".into());
    }
    if !state.server_started.load(Ordering::Acquire) {
        return Err("A ponte local não está ativa neste momento.".into());
    }
    let mut inner = state.inner.lock().map_err(|_| "A ponte local está indisponível.".to_string())?;
    if inner.context.is_none() {
        return Err("Abra primeiro uma inspeção ativa no Companion.".into());
    }
    inner.pairing = Some(CompanionExtensionPairing {
        extension_id,
        nonce,
        local_token: None,
        approved: false,
        created_at: Instant::now(),
        approved_at: None,
        nonce_consumed: false,
    });
    Ok(())
}

#[tauri::command]
fn approve_companion_extension_pairing(
    extension_id: String,
    state: tauri::State<'_, CompanionBridgeState>,
) -> Result<(), String> {
    if !valid_extension_id(&extension_id) {
        return Err("A identificação da extensão é inválida.".into());
    }
    let mut inner = state.inner.lock().map_err(|_| "A ponte local está indisponível.".to_string())?;
    let Some(pairing) = inner.pairing.as_mut().filter(|pairing| pairing.extension_id == extension_id) else {
        return Err("A solicitação de conexão não está mais ativa.".into());
    };
    if !companion_pairing_is_active(pairing) {
        return Err("A solicitação de conexão expirou. Inicie um novo pareamento.".into());
    }
    pairing.local_token = Some(Uuid::new_v4().to_string());
    pairing.approved = true;
    pairing.approved_at = Some(Instant::now());
    Ok(())
}

#[tauri::command]
fn deny_companion_extension_pairing(
    extension_id: String,
    state: tauri::State<'_, CompanionBridgeState>,
) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "A ponte local está indisponível.".to_string())?;
    if inner.pairing.as_ref().is_some_and(|pairing| pairing.extension_id == extension_id) {
        inner.pairing = None;
    }
    Ok(())
}

fn main() {
    #[cfg(desktop)]
    let builder = tauri::Builder::default().plugin(
        tauri_plugin_single_instance::init(|_app, _args, _cwd| {})
    );

    #[cfg(not(desktop))]
    let builder = tauri::Builder::default();

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_deep_link::init())
        .manage(CompanionBridgeState::default())
        .invoke_handler(tauri::generate_handler![exchange_companion_handoff_code, fetch_companion_missions, poll_companion_control, upload_companion_capture, validate_companion_mission, upload_companion_observation, start_companion_local_bridge, set_companion_bridge_context, clear_companion_bridge_context, register_companion_extension_pairing, approve_companion_extension_pairing, deny_companion_extension_pairing])
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar a Câmera do Layout");
}


#[cfg(test)]
mod companion_bridge_tests {
    use super::*;

    #[test]
    fn accepts_only_the_exact_loopback_host_header() {
        assert!(bridge_host_is_loopback("127.0.0.1:43127"));
        assert!(!bridge_host_is_loopback("localhost:43127"));
        assert!(!bridge_host_is_loopback("attacker.example"));
        assert!(!bridge_host_is_loopback("127.0.0.1"));
        assert!(!bridge_host_is_loopback("127.0.0.1:43128"));
    }

    #[test]
    fn accepts_only_chrome_extension_ids() {
        assert!(valid_extension_id("abcdefghijklmnopabcdefghijklmnop"));
        assert!(!valid_extension_id("abcdefghijklmnopabcdefghijklmnopx"));
        assert!(!valid_extension_id("abcdefghijklmnopabcdefghijklmn0p"));
        assert!(!valid_extension_id("chrome-extension://abcdefghijklmnopabcdefghijklmnop"));
    }

    #[test]
    fn accepts_only_the_exact_paired_extension_origin() {
        let id = "a".repeat(32);
        let origin = format!("chrome-extension://{id}");
        assert_eq!(bridge_extension_id_from_origin(&origin), Some(id.as_str()));
        assert_eq!(bridge_extension_id_from_origin(&format!("{origin}.evil")), None);
        assert_eq!(bridge_extension_id_from_origin("https://www.blogger.com"), None);
    }

    #[test]
    fn accepts_only_43_character_base64url_pairing_nonces() {
        assert!(valid_pairing_nonce("A".repeat(43).as_str()));
        assert!(!valid_pairing_nonce("A".repeat(42).as_str()));
        assert!(!valid_pairing_nonce("A".repeat(44).as_str()));
        let padded = "A".repeat(42) + "=";
        assert!(!valid_pairing_nonce(&padded));
    }

    #[test]
    fn pending_pairing_expires_after_two_minutes() {
        let pairing = CompanionExtensionPairing {
            extension_id: "a".repeat(32), nonce: "A".repeat(43), local_token: None,
            approved: false, created_at: Instant::now() - Duration::from_secs(121), approved_at: None, nonce_consumed: false,
        };
        assert!(!companion_pairing_is_active(&pairing));
    }

    #[test]
    fn approved_pairing_expires_after_fifteen_minutes() {
        let pairing = CompanionExtensionPairing {
            extension_id: "a".repeat(32), nonce: "A".repeat(43), local_token: Some("B".repeat(40)),
            approved: true, created_at: Instant::now(), approved_at: Some(Instant::now() - Duration::from_secs(901)), nonce_consumed: false,
        };
        assert!(!companion_pairing_is_active(&pairing));
    }

    #[test]
    fn expired_pairing_allows_only_authenticated_disconnect_route() {
        let extension_id = "a".repeat(32);
        let pairing = CompanionExtensionPairing {
            extension_id: extension_id.clone(), nonce: "A".repeat(43), local_token: Some("B".repeat(36)),
            approved: true, created_at: Instant::now(), approved_at: Some(Instant::now() - Duration::from_secs(901)), nonce_consumed: true,
        };
        assert!(companion_pairing_allows_path(&pairing, &extension_id, "/disconnect"));
        assert!(!companion_pairing_allows_path(&pairing, &extension_id, "/observation"));
        assert!(!companion_pairing_allows_path(&pairing, "c".repeat(32).as_str(), "/disconnect"));
    }

    #[test]
    fn validates_only_temporary_platform_token_shape() {
        assert!(valid_companion_token(&"A".repeat(40)));
        assert!(valid_companion_token(&"a".repeat(64)));
        assert!(!valid_companion_token(&"A".repeat(39)));
        assert!(!valid_companion_token(&"A".repeat(65)));
        assert!(!valid_companion_token("token with spaces"));
    }
}
