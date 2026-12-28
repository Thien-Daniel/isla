//! Loopback-only HTTP/1.1 IPC server (`127.0.0.1:47821/ipc`) for external Live Activity clients
//! such as WacOS (`isla_bridge.rs`).

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{Duration as ChronoDuration, Utc};
use isla_core::LiveActivity;
use isla_ipc::{IpcRequest, IpcResponse, DEFAULT_IPC_HOST, DEFAULT_IPC_PORT};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use uuid::Uuid;

use crate::IslaAppState;

const MAX_BODY_BYTES: usize = 64 * 1024;
const MAX_HEADER_BYTES: usize = 8 * 1024;
const IO_TIMEOUT: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RegisteredPlugin {
    app_id: String,
    display_name: String,
}

#[derive(Debug, Default)]
struct Registry {
    by_token: HashMap<String, RegisteredPlugin>,
    token_by_app: HashMap<String, String>,
    store_path: Option<PathBuf>,
}

fn tokens_store_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        return std::env::var_os("LOCALAPPDATA")
            .map(|d| PathBuf::from(d).join("iSla").join("ipc-tokens.json"));
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local").join("share")))
            .map(|d| d.join("iSla").join("ipc-tokens.json"))
    }
}

impl Registry {
    fn load(store_path: Option<PathBuf>) -> Self {
        let mut by_token: HashMap<String, RegisteredPlugin> = HashMap::new();
        if let Some(ref path) = store_path {
            match std::fs::read_to_string(path) {
                Ok(raw) => match serde_json::from_str(&raw) {
                    Ok(parsed) => by_token = parsed,
                    Err(e) => tracing::warn!("failed to parse IPC token store {}: {e}", path.display()),
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    tracing::debug!("no existing IPC token store at {}", path.display());
                }
                Err(e) => tracing::warn!("failed to read IPC token store {}: {e}", path.display()),
            }
        }
        let token_by_app = by_token
            .iter()
            .map(|(tok, plugin)| (plugin.app_id.clone(), tok.clone()))
            .collect();
        Self {
            by_token,
            token_by_app,
            store_path,
        }
    }

    fn save(&self) {
        let Some(ref path) = self.store_path else {
            return;
        };
        if let Some(parent) = path.parent() {
            if let Err(e) = std::fs::create_dir_all(parent) {
                tracing::warn!("failed to create IPC token dir {}: {e}", parent.display());
                return;
            }
        }
        match serde_json::to_string_pretty(&self.by_token) {
            Ok(json) => {
                if let Err(e) = std::fs::write(path, json) {
                    tracing::warn!("failed to write IPC token store {}: {e}", path.display());
                }
            }
            Err(e) => tracing::warn!("failed to serialize IPC tokens: {e}"),
        }
    }

    fn register(&mut self, app_id: String, display_name: String) -> String {
        if let Some(existing) = self.token_by_app.get(&app_id) {
            let token = existing.clone();
            if let Some(entry) = self.by_token.get_mut(&token) {
                entry.display_name = display_name;
            }
            self.save();
            return token;
        }
        let token = Uuid::new_v4().simple().to_string();
        self.token_by_app.insert(app_id.clone(), token.clone());
        self.by_token.insert(
            token.clone(),
            RegisteredPlugin {
                app_id,
                display_name,
            },
        );
        self.save();
        token
    }

    fn lookup(&self, token: &str) -> Option<&RegisteredPlugin> {
        self.by_token.get(token)
    }
}

struct HttpReply {
    status_line: &'static str,
    body: String,
}

fn json_reply(status_line: &'static str, resp: &IpcResponse) -> HttpReply {
    HttpReply {
        status_line,
        body: serde_json::to_string(resp).unwrap_or_else(|_| {
            r#"{"status":"error","code":"serialize_error","message":"failed to encode response"}"#
                .to_string()
        }),
    }
}

fn error_reply(status_line: &'static str, code: &str, message: &str) -> HttpReply {
    json_reply(
        status_line,
        &IpcResponse::Error {
            code: code.to_string(),
            message: message.to_string(),
        },
    )
}

fn parse_http_request(stream: &mut TcpStream) -> Result<(String, String, String), HttpReply> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 2048];
    let header_end = loop {
        let n = stream.read(&mut chunk).map_err(|_| {
            error_reply("400 Bad Request", "read_error", "failed to read request")
        })?;
        if n == 0 {
            return Err(error_reply(
                "400 Bad Request",
                "empty_request",
                "empty HTTP request",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = find_double_crlf(&buf) {
            break pos;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err(error_reply(
                "431 Request Header Fields Too Large",
                "headers_too_large",
                "HTTP headers exceed limit",
            ));
        }
    };

    let header_str = std::str::from_utf8(&buf[..header_end]).map_err(|_| {
        error_reply(
            "400 Bad Request",
            "invalid_headers",
            "headers must be valid UTF-8",
        )
    })?;
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts
        .next()
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("")
        .to_string();

    let mut content_length: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_length = v.trim().parse::<usize>().map_err(|_| {
                    error_reply(
                        "400 Bad Request",
                        "invalid_content_length",
                        "invalid Content-Length header",
                    )
                })?;
            }
        }
    }

    if content_length > MAX_BODY_BYTES {
        return Err(error_reply(
            "413 Payload Too Large",
            "payload_too_large",
            "request body exceeds 64 KiB limit",
        ));
    }

    let body_start = header_end + 4;
    let mut body_bytes = buf[body_start..].to_vec();
    while body_bytes.len() < content_length {
        let remaining = content_length - body_bytes.len();
        let to_read = remaining.min(chunk.len());
        let n = stream.read(&mut chunk[..to_read]).map_err(|_| {
            error_reply(
                "400 Bad Request",
                "read_error",
                "failed to read request body",
            )
        })?;
        if n == 0 {
            break;
        }
        body_bytes.extend_from_slice(&chunk[..n]);
    }
    body_bytes.truncate(content_length);

    let body = String::from_utf8(body_bytes).map_err(|_| {
        error_reply(
            "400 Bad Request",
            "invalid_utf8",
            "request body must be valid UTF-8",
        )
    })?;
    Ok((method, path, body))
}

fn find_double_crlf(bytes: &[u8]) -> Option<usize> {
    bytes.windows(4).position(|w| w == b"\r\n\r\n")
}

fn write_http_reply(stream: &mut TcpStream, reply: &HttpReply) {
    let raw = format!(
        "HTTP/1.1 {}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",
        reply.status_line,
        reply.body.len(),
        reply.body
    );
    let _ = stream.write_all(raw.as_bytes());
    let _ = stream.flush();
}

fn dispatch_ipc<F>(
    registry: &Mutex<Registry>,
    method: &str,
    path: &str,
    body: &str,
    with_engine: F,
) -> HttpReply
where
    F: FnOnce(&dyn Fn(&mut isla_core::NotchEngine) -> Result<Option<Uuid>, HttpReply>) -> HttpReply,
{
    if method != "POST" || path != "/ipc" {
        return error_reply("404 Not Found", "not_found", "expected POST /ipc");
    }

    let req: IpcRequest = match serde_json::from_str(body) {
        Ok(r) => r,
        Err(e) => {
            return error_reply(
                "400 Bad Request",
                "invalid_json",
                &format!("invalid IPC request: {e}"),
            )
        }
    };

    match req {
        IpcRequest::Ping => json_reply("200 OK", &IpcResponse::Ok { activity_id: None }),
        IpcRequest::Register(reg) => {
            let app_id = reg.app_id.trim();
            let display_name = reg.display_name.trim();
            if app_id.is_empty() || display_name.is_empty() {
                return error_reply(
                    "400 Bad Request",
                    "invalid_payload",
                    "app_id and display_name are required",
                );
            }
            // shortcut: auto-approves local loopback registration until Notch permission prompt UI is wired
            let token = match registry.lock() {
                Ok(mut r) => r.register(app_id.to_string(), display_name.to_string()),
                Err(_) => {
                    return error_reply(
                        "500 Internal Server Error",
                        "lock_error",
                        "registry lock poisoned",
                    )
                }
            };
            json_reply("200 OK", &IpcResponse::Registered { token })
        }
        IpcRequest::PushActivity { token, payload } => {
            let plugin = match registry.lock() {
                Ok(r) => r.lookup(&token).cloned(),
                Err(_) => {
                    return error_reply(
                        "500 Internal Server Error",
                        "lock_error",
                        "registry lock poisoned",
                    )
                }
            };
            let Some(plugin) = plugin else {
                return error_reply("401 Unauthorized", "unauthorized", "unknown plugin token");
            };

            let now = Utc::now();
            let id = payload.activity_id.unwrap_or_else(Uuid::new_v4);
            let expires_at = payload
                .ttl_secs
                .map(|s| now + ChronoDuration::seconds(s.clamp(5, 86400) as i64));
            let activity = LiveActivity {
                id,
                source_id: plugin.app_id,
                app_name: plugin.display_name,
                priority: payload.priority,
                compact_leading: payload.compact_leading,
                compact_trailing: payload.compact_trailing,
                progress: payload.progress.map(|p| p.clamp(0.0, 1.0)),
                accent_color: payload.accent_color,
                title: payload.title,
                subtitle: payload.subtitle,
                actions: payload.actions,
                updated_at: now,
                expires_at,
            };

            with_engine(&|engine| {
                engine.prune_expired(now);
                engine.upsert(activity.clone());
                Ok(Some(id))
            })
        }
        IpcRequest::DismissActivity { token, activity_id } => {
            let authorized = match registry.lock() {
                Ok(r) => r.lookup(&token).is_some(),
                Err(_) => {
                    return error_reply(
                        "500 Internal Server Error",
                        "lock_error",
                        "registry lock poisoned",
                    )
                }
            };
            if !authorized {
                return error_reply("401 Unauthorized", "unauthorized", "unknown plugin token");
            }
            with_engine(&|engine| {
                engine.remove(activity_id);
                Ok(Some(activity_id))
            })
        }
    }
}

pub fn spawn(app: AppHandle, running: Arc<AtomicBool>) {
    let bind_addr = format!("{DEFAULT_IPC_HOST}:{DEFAULT_IPC_PORT}");
    std::thread::Builder::new()
        .name("isla-ipc-server".into())
        .spawn(move || {
            let listener = match TcpListener::bind(&bind_addr) {
                Ok(l) => l,
                Err(e) => {
                    tracing::warn!("failed to bind IPC server on {bind_addr}: {e}");
                    return;
                }
            };
            if let Err(e) = listener.set_nonblocking(true) {
                tracing::warn!("failed to set IPC listener non-blocking: {e}");
                return;
            }
            tracing::info!("iSla loopback IPC server listening on http://{bind_addr}/ipc");

            let registry = Mutex::new(Registry::load(tokens_store_path()));

            while running.load(Ordering::SeqCst) {
                match listener.accept() {
                    Ok((mut stream, _addr)) => {
                        let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
                        let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
                        let _ = stream.set_nonblocking(false);

                        let reply = match parse_http_request(&mut stream) {
                            Ok((method, path, body)) => {
                                dispatch_ipc(&registry, &method, &path, &body, |op| {
                                    let state = app.state::<IslaAppState>();
                                    let mut engine = match state.engine.lock() {
                                        Ok(g) => g,
                                        Err(_) => {
                                            return error_reply(
                                                "500 Internal Server Error",
                                                "lock_error",
                                                "notch engine lock poisoned",
                                            )
                                        }
                                    };
                                    match op(&mut engine) {
                                        Ok(activity_id) => {
                                            let snap = engine.snapshot();
                                            drop(engine);
                                            let _ = app.emit_to(
                                                "notch",
                                                "isla://notch-snapshot",
                                                &snap,
                                            );
                                            json_reply("200 OK", &IpcResponse::Ok { activity_id })
                                        }
                                        Err(err) => err,
                                    }
                                })
                            }
                            Err(err) => err,
                        };
                        write_http_reply(&mut stream, &reply);
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    Err(_) => {
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
            }
        })
        .ok();
}

#[cfg(test)]
mod tests {
    use super::*;
    use isla_core::{NotchDisplayMode, NotchEngine, SpringPhysics};

    fn run_with_engine(
        registry: &Mutex<Registry>,
        engine: &Mutex<NotchEngine>,
        method: &str,
        path: &str,
        body: &str,
    ) -> HttpReply {
        dispatch_ipc(registry, method, path, body, |op| {
            let mut guard = engine.lock().unwrap();
            match op(&mut guard) {
                Ok(activity_id) => json_reply("200 OK", &IpcResponse::Ok { activity_id }),
                Err(err) => err,
            }
        })
    }

    #[test]
    fn ipc_lifecycle_and_wacos_payload_compat() {
        let registry = Mutex::new(Registry::default());
        let engine = Mutex::new(NotchEngine::new(SpringPhysics::default()));

        // 1. Ping
        let ping = run_with_engine(&registry, &engine, "POST", "/ipc", r#"{"op":"ping"}"#);
        assert_eq!(ping.status_line, "200 OK");
        assert!(ping.body.contains(r#""status":"ok""#));

        // 2. Wrong path -> 404
        let miss = run_with_engine(&registry, &engine, "GET", "/other", "");
        assert_eq!(miss.status_line, "404 Not Found");

        // 3. Register (exact WacOS request body)
        let reg_body = r#"{"op":"register","app_id":"com.wacos.shell","display_name":"WacOS","description":"Forwards WacOS timers, downloads, assistant status, and alerts to iSla Notch"}"#;
        let reg = run_with_engine(&registry, &engine, "POST", "/ipc", reg_body);
        assert_eq!(reg.status_line, "200 OK");
        let parsed_reg: IpcResponse = serde_json::from_str(&reg.body).unwrap();
        let token = match parsed_reg {
            IpcResponse::Registered { token } => token,
            other => panic!("expected Registered, got {other:?}"),
        };

        // Re-registering same app_id returns the same token
        let reg2 = run_with_engine(&registry, &engine, "POST", "/ipc", reg_body);
        assert!(reg2.body.contains(&token));

        // 4. Unauthorized push rejected with 401
        let bad_push = format!(
            r#"{{"op":"push_activity","token":"bad","payload":{{"priority":"normal","title":"Timer","compact_leading":"timer","accent_color":"#FF9F0A","ttl_secs":300}}}}"#
        );
        let unauth = run_with_engine(&registry, &engine, "POST", "/ipc", &bad_push);
        assert_eq!(unauth.status_line, "401 Unauthorized");
        assert!(unauth.body.contains(r#""code":"unauthorized""#));

        // 5. PushActivity omitting `actions` (exact WacOS format)
        let push_body = format!(
            r#"{{"op":"push_activity","token":"{token}","payload":{{"priority":"normal","title":"Timer","subtitle":"Em andamento","compact_leading":"timer","compact_trailing":"04:59","progress":0.950,"accent_color":"#FF9F0A","ttl_secs":300}}}}"#
        );
        let push = run_with_engine(&registry, &engine, "POST", "/ipc", &push_body);
        assert_eq!(push.status_line, "200 OK");
        let parsed_push: IpcResponse = serde_json::from_str(&push.body).unwrap();
        let activity_id = match parsed_push {
            IpcResponse::Ok {
                activity_id: Some(id),
            } => id,
            other => panic!("expected Ok with activity_id, got {other:?}"),
        };
        assert_eq!(engine.lock().unwrap().snapshot().mode, NotchDisplayMode::Compact);

        // 6. DismissActivity
        let dismiss_body = format!(
            r#"{{"op":"dismiss_activity","token":"{token}","activity_id":"{activity_id}"}}"#
        );
        let dismiss = run_with_engine(&registry, &engine, "POST", "/ipc", &dismiss_body);
        assert_eq!(dismiss.status_line, "200 OK");
        assert_eq!(engine.lock().unwrap().snapshot().mode, NotchDisplayMode::Idle);
    }

    #[test]
    fn registry_persists_tokens_across_restart() {
        let path = std::env::temp_dir().join(format!("isla-ipc-tokens-test-{}.json", Uuid::new_v4()));
        let token = {
            let mut reg = Registry::load(Some(path.clone()));
            reg.register("com.wacos.shell".to_string(), "WacOS".to_string())
        };
        let mut reloaded = Registry::load(Some(path.clone()));
        assert_eq!(
            reloaded.lookup(&token).map(|p| p.app_id.as_str()),
            Some("com.wacos.shell")
        );
        let same_token = reloaded.register("com.wacos.shell".to_string(), "WacOS".to_string());
        assert_eq!(same_token, token);
        let _ = std::fs::remove_file(&path);
    }
}
