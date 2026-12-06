//! Security-first Google OAuth 2.0 (PKCE) & OS Keyring token vault.
//!
//! Design principles:
//! - Uses system browser OAuth 2.0 Authorization Code Flow with PKCE (RFC 7636)
//!   and an ephemeral `127.0.0.1` loopback listener.
//! - Natively supports Google 2FA, Passkeys, and Hardware Security Keys without
//!   Isla ever handling user credentials.
//! - Tokens are stored exclusively inside the OS credential vault (Windows Credential Manager),
//!   never written to plaintext JSON files.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Minimal least-privilege Google OAuth scopes required by Isla's synced mini-apps.
pub const GOOGLE_SCOPES: &[&str] = &[
    "openid",
    "email",
    "profile",
    // Calendar mini-app (read/write events)
    "https://www.googleapis.com/auth/calendar.events",
    // Reminders mini-app (Google Tasks)
    "https://www.googleapis.com/auth/tasks",
    // Notes mini-app (isolated hidden appDataFolder — cannot see user's personal Drive files!)
    "https://www.googleapis.com/auth/drive.appdata",
];

#[derive(Debug, Error)]
pub enum AuthError {
    #[error("missing ISLA_GOOGLE_CLIENT_ID configuration")]
    MissingClientId,
    #[error("OAuth PKCE flow failed: {0}")]
    OAuthFlowFailed(String),
    #[error("OS keyring error: {0}")]
    KeyringError(String),
    #[error("user is not signed in")]
    NotSignedIn,
}

/// Public client configuration (no hardcoded secret required for desktop PKCE).
#[derive(Debug, Clone)]
pub struct GoogleOAuthConfig {
    pub client_id: String,
    pub scopes: Vec<String>,
}

impl GoogleOAuthConfig {
    pub fn from_env() -> Result<Self, AuthError> {
        let client_id = std::env::var("ISLA_GOOGLE_CLIENT_ID")
            .map_err(|_| AuthError::MissingClientId)?;
        if client_id.trim().is_empty() || client_id.contains("your-google-desktop-client-id") {
            return Err(AuthError::MissingClientId);
        }
        Ok(Self {
            client_id,
            scopes: GOOGLE_SCOPES.iter().map(|s| (*s).to_string()).collect(),
        })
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

/// Token bundle persisted ONLY inside the OS Keychain / Windows Credential Manager.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecretTokenBundle {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_at: DateTime<Utc>,
}

/// Supported BYO-AI (Bring Your Own API Key) providers accessible from the iSla Notch.
/// API keys are stored strictly in the OS credential vault, never in plaintext config.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiProviderKind {
    Gemini,
    OpenAi,
    Anthropic,
    /// Local Ollama / LM Studio / custom OpenAI-compatible endpoint.
    CustomOpenAiCompatible,
}

/// Non-secret metadata for a user-configured AI provider (the API key lives in `TokenVault`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiProviderProfile {
    pub id: String,
    pub provider: AiProviderKind,
    pub display_name: String,
    pub model: String,
    pub base_url: Option<String>,
    pub has_api_key_stored: bool,
}

/// Trait abstracting secure OS-level secret storage (implemented via `keyring` in Phase 3).
pub trait TokenVault: Send + Sync {
    fn save_tokens(&self, account_key: &str, bundle: &SecretTokenBundle) -> Result<(), AuthError>;
    fn load_tokens(&self, account_key: &str) -> Result<Option<SecretTokenBundle>, AuthError>;
    fn delete_tokens(&self, account_key: &str) -> Result<(), AuthError>;
    fn save_api_key(&self, secret_key: &str, api_key: &str) -> Result<(), AuthError>;
    fn load_api_key(&self, secret_key: &str) -> Result<Option<String>, AuthError>;
    fn delete_api_key(&self, secret_key: &str) -> Result<(), AuthError>;
}
