//! Security-first Google OAuth 2.0 (PKCE) & OS Keyring token vault.
//!
//! Design principles:
//! - Uses system browser OAuth 2.0 Authorization Code Flow with PKCE (RFC 7636)
//!   and an ephemeral `127.0.0.1` loopback listener.
//! - Natively supports Google 2FA, Passkeys, and Hardware Security Keys without
//!   iSla ever handling user passwords.
//! - Tokens and OAuth client credentials are stored exclusively inside the OS
//!   credential vault (Windows Credential Manager), never hardcoded in Git.

use std::time::Duration;

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const KEYRING_SERVICE: &str = "app.isla.desktop";
const KEY_TOKENS: &str = "google_oauth_tokens";
const KEY_PROFILE: &str = "google_account_profile";
const KEY_CLIENT_CFG: &str = "google_oauth_client_cfg";
const KEY_WEATHER_OWM: &str = "weather_owm_api_key";
const KEY_WEATHER_API: &str = "weather_api_key";

/// Minimal least-privilege Google OAuth scopes required by iSla's synced mini-apps.
pub const GOOGLE_SCOPES: &[&str] = &[
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/calendar.events",
    "https://www.googleapis.com/auth/tasks",
    "https://www.googleapis.com/auth/drive.appdata",
];

#[derive(Debug, Error)]
pub enum AuthError {
    #[error("chưa cấu hình Google OAuth Desktop Client ID")]
    MissingClientId,
    #[error("OAuth PKCE flow failed: {0}")]
    OAuthFlowFailed(String),
    #[error("OS keyring error: {0}")]
    KeyringError(String),
    #[error("user is not signed in")]
    NotSignedIn,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredClientConfig {
    pub client_id: String,
    pub client_secret: Option<String>,
}

/// Public client configuration (loaded from env or OS Credential Manager).
#[derive(Debug, Clone)]
pub struct GoogleOAuthConfig {
    pub client_id: String,
    pub client_secret: Option<String>,
    pub scopes: Vec<String>,
}

impl GoogleOAuthConfig {
    pub fn from_env() -> Result<Self, AuthError> {
        let client_id = std::env::var("ISLA_GOOGLE_CLIENT_ID")
            .map_err(|_| AuthError::MissingClientId)?;
        if client_id.trim().is_empty() || client_id.contains("your-google-desktop-client-id") {
            return Err(AuthError::MissingClientId);
        }
        let client_secret = std::env::var("ISLA_GOOGLE_CLIENT_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty());
        Ok(Self {
            client_id: client_id.trim().to_string(),
            client_secret,
            scopes: GOOGLE_SCOPES.iter().map(|s| (*s).to_string()).collect(),
        })
    }

    pub fn from_compile_env() -> Result<Self, AuthError> {
        let client_id = option_env!("ISLA_GOOGLE_CLIENT_ID")
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.contains("your-google-desktop-client-id"))
            .ok_or(AuthError::MissingClientId)?;
        let client_secret = option_env!("ISLA_GOOGLE_CLIENT_SECRET")
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        Ok(Self {
            client_id: client_id.to_string(),
            client_secret,
            scopes: GOOGLE_SCOPES.iter().map(|s| (*s).to_string()).collect(),
        })
    }

    pub fn load_active() -> Result<Self, AuthError> {
        if let Ok(env_cfg) = Self::from_env() {
            return Ok(env_cfg);
        }
        if let Ok(Some(saved)) = load_stored_client_config() {
            if !saved.client_id.trim().is_empty() {
                return Ok(Self {
                    client_id: saved.client_id.trim().to_string(),
                    client_secret: saved.client_secret.filter(|s| !s.trim().is_empty()),
                    scopes: GOOGLE_SCOPES.iter().map(|s| (*s).to_string()).collect(),
                });
            }
        }
        Self::from_compile_env()
    }
}

/// Authenticated user profile summary safe to expose to the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountProfile {
    pub provider: String,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub connected_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleAuthStatus {
    pub profile: Option<AccountProfile>,
    pub has_client_id: bool,
    pub has_saved_session: bool,
    pub using_builtin_client: bool,
    pub client_id_hint: Option<String>,
}

/// Optional BYO Weather provider keys persisted strictly in OS Credential Manager.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct WeatherApiKeys {
    pub owm_api_key: String,
    pub weather_api_key: String,
}

/// Token bundle persisted ONLY inside the OS Keychain / Windows Credential Manager.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretTokenBundle {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderKind {
    Gemini,
    OpenAi,
    Anthropic,
    CustomOpenAiCompatible,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderProfile {
    pub id: String,
    pub provider: AiProviderKind,
    pub display_name: String,
    pub model: String,
    pub base_url: Option<String>,
    pub has_api_key_stored: bool,
}

pub trait TokenVault: Send + Sync {
    fn save_tokens(&self, account_key: &str, bundle: &SecretTokenBundle) -> Result<(), AuthError>;
    fn load_tokens(&self, account_key: &str) -> Result<Option<SecretTokenBundle>, AuthError>;
    fn delete_tokens(&self, account_key: &str) -> Result<(), AuthError>;
    fn save_api_key(&self, secret_key: &str, api_key: &str) -> Result<(), AuthError>;
    fn load_api_key(&self, secret_key: &str) -> Result<Option<String>, AuthError>;
    fn delete_api_key(&self, secret_key: &str) -> Result<(), AuthError>;
}

/// Native OS Keyring / Windows Credential Manager vault implementation.
#[derive(Debug, Default, Clone, Copy)]
pub struct OsKeyringVault;

impl OsKeyringVault {
    fn set_secret(key: &str, value: &str) -> Result<(), AuthError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, key)
            .map_err(|e| AuthError::KeyringError(e.to_string()))?;
        entry
            .set_password(value)
            .map_err(|e| AuthError::KeyringError(e.to_string()))
    }

    fn get_secret(key: &str) -> Result<Option<String>, AuthError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, key)
            .map_err(|e| AuthError::KeyringError(e.to_string()))?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(AuthError::KeyringError(e.to_string())),
        }
    }

    fn delete_secret(key: &str) -> Result<(), AuthError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, key)
            .map_err(|e| AuthError::KeyringError(e.to_string()))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(AuthError::KeyringError(e.to_string())),
        }
    }
}

impl TokenVault for OsKeyringVault {
    fn save_tokens(&self, account_key: &str, bundle: &SecretTokenBundle) -> Result<(), AuthError> {
        let json =
            serde_json::to_string(bundle).map_err(|e| AuthError::KeyringError(e.to_string()))?;
        Self::set_secret(account_key, &json)
    }

    fn load_tokens(&self, account_key: &str) -> Result<Option<SecretTokenBundle>, AuthError> {
        let Some(raw) = Self::get_secret(account_key)? else {
            return Ok(None);
        };
        let parsed = serde_json::from_str(&raw).map_err(|e| AuthError::KeyringError(e.to_string()))?;
        Ok(Some(parsed))
    }

    fn delete_tokens(&self, account_key: &str) -> Result<(), AuthError> {
        Self::delete_secret(account_key)
    }

    fn save_api_key(&self, secret_key: &str, api_key: &str) -> Result<(), AuthError> {
        Self::set_secret(secret_key, api_key)
    }

    fn load_api_key(&self, secret_key: &str) -> Result<Option<String>, AuthError> {
        Self::get_secret(secret_key)
    }

    fn delete_api_key(&self, secret_key: &str) -> Result<(), AuthError> {
        Self::delete_secret(secret_key)
    }
}

pub fn save_stored_client_config(
    client_id: String,
    client_secret: Option<String>,
) -> Result<(), AuthError> {
    let clean_id = client_id.trim().to_string();
    if clean_id.is_empty() {
        return OsKeyringVault::delete_secret(KEY_CLIENT_CFG);
    }
    let cfg = StoredClientConfig {
        client_id: clean_id,
        client_secret: client_secret
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty()),
    };
    let json = serde_json::to_string(&cfg).map_err(|e| AuthError::KeyringError(e.to_string()))?;
    OsKeyringVault::set_secret(KEY_CLIENT_CFG, &json)
}

pub fn load_stored_client_config() -> Result<Option<StoredClientConfig>, AuthError> {
    let Some(raw) = OsKeyringVault::get_secret(KEY_CLIENT_CFG)? else {
        return Ok(None);
    };
    Ok(serde_json::from_str(&raw).ok())
}

pub fn load_weather_api_keys() -> WeatherApiKeys {
    WeatherApiKeys {
        owm_api_key: OsKeyringVault::get_secret(KEY_WEATHER_OWM)
            .ok()
            .flatten()
            .unwrap_or_default(),
        weather_api_key: OsKeyringVault::get_secret(KEY_WEATHER_API)
            .ok()
            .flatten()
            .unwrap_or_default(),
    }
}

pub fn save_weather_api_keys(
    owm_api_key: Option<String>,
    weather_api_key: Option<String>,
) -> Result<(), AuthError> {
    if let Some(owm) = owm_api_key {
        let trimmed = owm.trim();
        if trimmed.is_empty() {
            OsKeyringVault::delete_secret(KEY_WEATHER_OWM)?;
        } else {
            OsKeyringVault::set_secret(KEY_WEATHER_OWM, trimmed)?;
        }
    }
    if let Some(wapi) = weather_api_key {
        let trimmed = wapi.trim();
        if trimmed.is_empty() {
            OsKeyringVault::delete_secret(KEY_WEATHER_API)?;
        } else {
            OsKeyringVault::set_secret(KEY_WEATHER_API, trimmed)?;
        }
    }
    Ok(())
}

/// Validates that a Google avatar URL is strictly HTTPS on `googleusercontent.com`
/// and compact enough to stay well below Windows Credential Manager's 2,560-byte limit.
fn sanitize_google_avatar_url(url: Option<String>) -> Option<String> {
    let raw = url?.trim().to_string();
    if raw.is_empty() || raw.len() > 512 || !raw.starts_with("https://") {
        return None;
    }
    let after_scheme = &raw["https://".len()..];
    let host = after_scheme.split('/').next().unwrap_or("");
    let host_no_port = host.split(':').next().unwrap_or("");
    if host_no_port == "googleusercontent.com"
        || host_no_port.ends_with(".googleusercontent.com")
    {
        Some(raw)
    } else {
        None
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub fn load_saved_google_profile() -> Option<AccountProfile> {
    let raw = OsKeyringVault::get_secret(KEY_PROFILE).ok()??;
    let mut parsed: AccountProfile = serde_json::from_str(&raw).ok()?;
    // Strip any legacy oversized/untrusted avatar field just in case
    if let Some(ref url) = parsed.avatar_url {
        if !url.starts_with("https://") {
            parsed.avatar_url = None;
        }
    }
    Some(parsed)
}

pub fn get_google_auth_status() -> GoogleAuthStatus {
    let profile = load_saved_google_profile();
    let has_saved_session = OsKeyringVault
        .load_tokens(KEY_TOKENS)
        .ok()
        .flatten()
        .is_some();
    let has_custom = GoogleOAuthConfig::from_env().is_ok()
        || load_stored_client_config()
            .ok()
            .flatten()
            .is_some_and(|c| !c.client_id.trim().is_empty());
    let cfg = GoogleOAuthConfig::load_active().ok();
    let using_builtin_client = !has_custom && GoogleOAuthConfig::from_compile_env().is_ok();
    let client_id_hint = cfg.as_ref().map(|c| {
        let id = &c.client_id;
        if id.len() > 16 {
            format!("{}…{}", &id[..8], &id[id.len() - 8..])
        } else {
            id.clone()
        }
    });
    GoogleAuthStatus {
        profile,
        has_client_id: cfg.is_some(),
        has_saved_session,
        using_builtin_client,
        client_id_hint,
    }
}

pub async fn sign_out_google_account() -> Result<(), AuthError> {
    // Best-effort remote token revocation on Google's OAuth 2.0 endpoint before local wipe
    if let Ok(Some(bundle)) = OsKeyringVault.load_tokens(KEY_TOKENS) {
        let token_to_revoke = bundle.refresh_token.unwrap_or(bundle.access_token);
        if !token_to_revoke.trim().is_empty() {
            if let Ok(http) = reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
            {
                let body = format!("token={}", percent_encode(&token_to_revoke));
                let _ = http
                    .post("https://oauth2.googleapis.com/revoke")
                    .header("Content-Type", "application/x-www-form-urlencoded")
                    .body(body)
                    .send()
                    .await;
            }
        }
    }
    let _ = OsKeyringVault::delete_secret(KEY_TOKENS);
    let _ = OsKeyringVault::delete_secret(KEY_PROFILE);
    Ok(())
}

fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for b in input.bytes() {
        let safe = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~');
        if safe {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn generate_pkce_verifier() -> String {
    let mut buf = [0u8; 48];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

fn open_system_browser(url: &str) -> Result<(), AuthError> {
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .spawn()
            .map_err(|e| AuthError::OAuthFlowFailed(format!("không thể mở trình duyệt: {e}")))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        Err(AuthError::OAuthFlowFailed("chỉ hỗ trợ mở trình duyệt trên Windows".into()))
    }
}

#[derive(Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

#[derive(Deserialize)]
struct GoogleUserInfo {
    email: Option<String>,
    name: Option<String>,
    picture: Option<String>,
}

/// Runs a full RFC 7636 OAuth 2.0 PKCE sign-in flow in the user's system browser (2FA-safe),
/// fetches Google name/email/avatar, and persists tokens strictly in Windows Credential Manager.
pub async fn run_google_pkce_sign_in() -> Result<AccountProfile, AuthError> {
    let cfg = GoogleOAuthConfig::load_active()?;
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(format!("bind loopback failed: {e}")))?;
    let port = listener
        .local_addr()
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let verifier = generate_pkce_verifier();
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state_token = generate_pkce_verifier();

    let scope_str = cfg.scopes.join(" ");
    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&code_challenge={}&code_challenge_method=S256&state={}&access_type=offline&prompt=consent",
        percent_encode(&cfg.client_id),
        percent_encode(&redirect_uri),
        percent_encode(&scope_str),
        percent_encode(&challenge),
        percent_encode(&state_token),
    );

    open_system_browser(&auth_url)?;

    // Wait up to 3 minutes for the browser loopback `/callback` request
    // (loop to ignore unrelated browser probes such as `/favicon.ico`).
    let deadline = tokio::time::Instant::now() + Duration::from_secs(180);
    let mut code: Option<String> = None;
    let mut returned_state: Option<String> = None;
    let mut oauth_err: Option<String> = None;

    loop {
        let remaining = deadline
            .checked_duration_since(tokio::time::Instant::now())
            .ok_or_else(|| {
                AuthError::OAuthFlowFailed("Hết thời gian chờ đăng nhập Google (3 phút).".into())
            })?;
        let (mut stream, _) = tokio::time::timeout(remaining, listener.accept())
            .await
            .map_err(|_| {
                AuthError::OAuthFlowFailed("Hết thời gian chờ đăng nhập Google (3 phút).".into())
            })?
            .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

        let mut req_buf = [0u8; 4096];
        let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut req_buf))
            .await
            .ok()
            .and_then(|r| r.ok())
            .unwrap_or(0);
        if n == 0 {
            continue;
        }
        let req_str = String::from_utf8_lossy(&req_buf[..n]);
        let first_line = req_str.lines().next().unwrap_or("");
        let mut parts = first_line.split_whitespace();
        let method = parts.next().unwrap_or("");
        let path_part = parts.next().unwrap_or("");

        if method != "GET" || !(path_part == "/callback" || path_part.starts_with("/callback?")) {
            let not_found =
                "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(not_found.as_bytes()).await;
            let _ = stream.shutdown().await;
            continue;
        }

        let query = path_part.split_once('?').map(|(_, q)| q).unwrap_or("");
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                match k {
                    "code" => code = Some(percent_decode(v)),
                    "state" => returned_state = Some(percent_decode(v)),
                    "error" => oauth_err = Some(percent_decode(v)),
                    _ => {}
                }
            }
        }

        let state_valid = returned_state
            .as_deref()
            .is_some_and(|s| constant_time_eq(s.as_bytes(), state_token.as_bytes()));

        let html_body = if oauth_err.is_none() && code.is_some() && state_valid {
            "<!doctype html><html><meta charset='utf-8'><body style='font-family:system-ui;background:#18191c;color:#f5f5f7;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center'><h2>Đăng nhập Google thành công</h2><p style='opacity:.75'>Bạn có thể đóng tab này và quay lại ứng dụng iSla.</p></div></body></html>"
        } else {
            "<!doctype html><html><meta charset='utf-8'><body style='font-family:system-ui;background:#18191c;color:#ff6961;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div style='text-align:center'><h2>Đăng nhập bị hủy hoặc thất bại</h2><p style='opacity:.75;color:#f5f5f7'>Vui lòng quay lại iSla và thử lại.</p></div></body></html>"
        };
        let http_resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html_body.len(),
            html_body
        );
        let _ = stream.write_all(http_resp.as_bytes()).await;
        let _ = stream.shutdown().await;
        break;
    }

    if let Some(err) = oauth_err {
        let safe_err: String = err.chars().take(64).collect();
        return Err(AuthError::OAuthFlowFailed(format!("Google từ chối: {safe_err}")));
    }
    if !returned_state
        .as_deref()
        .is_some_and(|s| constant_time_eq(s.as_bytes(), state_token.as_bytes()))
    {
        return Err(AuthError::OAuthFlowFailed("CSRF state không khớp.".into()));
    }
    let auth_code = code.ok_or_else(|| AuthError::OAuthFlowFailed("Thiếu authorization code.".into()))?;

    // Exchange code + PKCE verifier for access/refresh tokens
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    let mut body_parts = vec![
        format!("client_id={}", percent_encode(&cfg.client_id)),
        format!("code={}", percent_encode(&auth_code)),
        format!("code_verifier={}", percent_encode(&verifier)),
        "grant_type=authorization_code".to_string(),
        format!("redirect_uri={}", percent_encode(&redirect_uri)),
    ];
    if let Some(sec) = cfg.client_secret {
        body_parts.push(format!("client_secret={}", percent_encode(&sec)));
    }
    let form_body = body_parts.join("&");

    let tok_res = http
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(form_body)
        .send()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    if !tok_res.status().is_success() {
        let status = tok_res.status().as_u16();
        let err_code = tok_res
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string))
            .unwrap_or_else(|| format!("HTTP {status}"));
        let hint = match err_code.as_str() {
            "invalid_client" => "Sai hoặc thiếu OAuth Client Secret (Desktop app).",
            "invalid_grant" => "Mã xác thực đã hết hạn, vui lòng bấm Đăng nhập lại.",
            "access_denied" => "Bạn đã từ chối cấp quyền truy cập.",
            _ => "Vui lòng kiểm tra cấu hình OAuth hoặc thử đăng nhập lại.",
        };
        return Err(AuthError::OAuthFlowFailed(format!(
            "Đổi token thất bại ({err_code}): {hint}"
        )));
    }
    let tok: GoogleTokenResponse = tok_res
        .json()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    // Fetch real Google user profile (name, email, avatar URL)
    let info_res = http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(&tok.access_token)
        .send()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    let info: GoogleUserInfo = info_res
        .json()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    // Store ONLY the compact validated https://*.googleusercontent.com URL (~120 bytes)
    // so KEY_PROFILE stays far below Windows Credential Manager's 2,560-byte blob limit.
    let avatar_url = sanitize_google_avatar_url(info.picture);

    let expires_at = Utc::now() + chrono::Duration::seconds(tok.expires_in.unwrap_or(3600));
    let bundle = SecretTokenBundle {
        access_token: tok.access_token,
        refresh_token: tok.refresh_token,
        expires_at,
    };
    OsKeyringVault.save_tokens(KEY_TOKENS, &bundle)?;

    let email = info.email.unwrap_or_else(|| "google-user@gmail.com".to_string());
    let display_name = info
        .name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| email.split('@').next().unwrap_or("Google User").to_string());

    let profile = AccountProfile {
        provider: "google".to_string(),
        email,
        display_name,
        avatar_url,
        connected_at: Utc::now(),
    };
    if let Ok(profile_json) = serde_json::to_string(&profile) {
        OsKeyringVault::set_secret(KEY_PROFILE, &profile_json)?;
    }

    Ok(profile)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncedCalendarEvent {
    pub id: String,
    pub title: String,
    pub date: String,
    pub start_hour: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncedTaskItem {
    pub id: String,
    pub text: String,
    pub done: bool,
    pub due_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GoogleSyncSnapshot {
    pub profile: AccountProfile,
    pub calendar_events: Vec<SyncedCalendarEvent>,
    pub tasks: Vec<SyncedTaskItem>,
    pub synced_at: DateTime<Utc>,
}

async fn ensure_fresh_access_token(http: &reqwest::Client) -> Result<String, AuthError> {
    let mut bundle = OsKeyringVault
        .load_tokens(KEY_TOKENS)?
        .ok_or(AuthError::NotSignedIn)?;

    if bundle.expires_at > Utc::now() + chrono::Duration::seconds(90) {
        return Ok(bundle.access_token);
    }

    let refresh_tok = bundle
        .refresh_token
        .clone()
        .ok_or_else(|| AuthError::OAuthFlowFailed("Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.".into()))?;
    let cfg = GoogleOAuthConfig::load_active()?;

    let mut body_parts = vec![
        format!("client_id={}", percent_encode(&cfg.client_id)),
        format!("refresh_token={}", percent_encode(&refresh_tok)),
        "grant_type=refresh_token".to_string(),
    ];
    if let Some(sec) = cfg.client_secret {
        body_parts.push(format!("client_secret={}", percent_encode(&sec)));
    }

    let res = http
        .post("https://oauth2.googleapis.com/token")
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body_parts.join("&"))
        .send()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    if !res.status().is_success() {
        return Err(AuthError::OAuthFlowFailed("Không thể làm mới token Google.".into()));
    }
    let tok: GoogleTokenResponse = res
        .json()
        .await
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    bundle.access_token = tok.access_token.clone();
    if let Some(new_ref) = tok.refresh_token {
        bundle.refresh_token = Some(new_ref);
    }
    bundle.expires_at = Utc::now() + chrono::Duration::seconds(tok.expires_in.unwrap_or(3600));
    OsKeyringVault.save_tokens(KEY_TOKENS, &bundle)?;
    Ok(bundle.access_token)
}

/// Syncs Google Profile, upcoming Google Calendar events, and Google Tasks using the
/// OS-Keyring protected OAuth 2.0 token (with automatic refresh token renewal).
pub async fn sync_google_workspace_data() -> Result<GoogleSyncSnapshot, AuthError> {
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| AuthError::OAuthFlowFailed(e.to_string()))?;

    let access_token = ensure_fresh_access_token(&http).await?;
    let mut profile = load_saved_google_profile().unwrap_or_else(|| AccountProfile {
        provider: "google".to_string(),
        email: String::new(),
        display_name: "Google User".to_string(),
        avatar_url: None,
        connected_at: Utc::now(),
    });

    // 1. Refresh Google profile (display name & compact validated avatar URL)
    if let Ok(info_res) = http
        .get("https://openidconnect.googleapis.com/v1/userinfo")
        .bearer_auth(&access_token)
        .send()
        .await
    {
        if let Ok(info) = info_res.json::<GoogleUserInfo>().await {
            if let Some(name) = info.name.filter(|s| !s.trim().is_empty()) {
                profile.display_name = name;
            }
            if let Some(email) = info.email {
                profile.email = email;
            }
            if let Some(safe_pic) = sanitize_google_avatar_url(info.picture) {
                profile.avatar_url = Some(safe_pic);
            }
            if let Ok(json) = serde_json::to_string(&profile) {
                let _ = OsKeyringVault::set_secret(KEY_PROFILE, &json);
            }
        }
    }

    // 2. Fetch upcoming Google Calendar events
    let mut calendar_events = Vec::new();
    let time_min = (Utc::now() - chrono::Duration::days(14)).to_rfc3339();
    let cal_url = format!(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=40&singleEvents=true&orderBy=startTime&timeMin={}",
        percent_encode(&time_min)
    );
    if let Ok(resp) = http.get(&cal_url).bearer_auth(&access_token).send().await {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(items) = val.get("items").and_then(|v| v.as_array()) {
                    for it in items {
                        let id = it
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or_default()
                            .to_string();
                        let title = it
                            .get("summary")
                            .and_then(|v| v.as_str())
                            .unwrap_or("(Không tiêu đề)")
                            .to_string();
                        let start_obj = it.get("start");
                        let dt_str = start_obj
                            .and_then(|s| s.get("dateTime").or_else(|| s.get("date")))
                            .and_then(|v| v.as_str())
                            .unwrap_or_default();
                        if dt_str.len() >= 10 {
                            let date = dt_str[..10].to_string();
                            let start_hour = if dt_str.len() >= 13 {
                                dt_str[11..13].parse::<u32>().ok()
                            } else {
                                None
                            };
                            calendar_events.push(SyncedCalendarEvent {
                                id: format!("gcal-{id}"),
                                title,
                                date,
                                start_hour,
                            });
                        }
                    }
                }
            }
        }
    }

    // 3. Fetch Google Tasks
    let mut tasks = Vec::new();
    if let Ok(resp) = http
        .get("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks?maxResults=50&showCompleted=true")
        .bearer_auth(&access_token)
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(val) = resp.json::<serde_json::Value>().await {
                if let Some(items) = val.get("items").and_then(|v| v.as_array()) {
                    for it in items {
                        let id = it
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or_default()
                            .to_string();
                        let text = it
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or_default()
                            .trim()
                            .to_string();
                        if text.is_empty() {
                            continue;
                        }
                        let done = it.get("status").and_then(|v| v.as_str()) == Some("completed");
                        let due_date = it
                            .get("due")
                            .and_then(|v| v.as_str())
                            .and_then(|s| (s.len() >= 10).then(|| s[..10].to_string()));
                        tasks.push(SyncedTaskItem {
                            id: format!("gtask-{id}"),
                            text,
                            done,
                            due_date,
                        });
                    }
                }
            }
        }
    }

    Ok(GoogleSyncSnapshot {
        profile,
        calendar_events,
        tasks,
        synced_at: Utc::now(),
    })
}
