#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use reqwest::multipart::{Form, Part};
use serde_json::Value;
use std::time::Duration;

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
        .invoke_handler(tauri::generate_handler![exchange_companion_handoff_code, fetch_companion_missions, poll_companion_control, upload_companion_capture, validate_companion_mission, upload_companion_observation])
        .run(tauri::generate_context!())
        .expect("Não foi possível iniciar a Câmera do Layout");
}
