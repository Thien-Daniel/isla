//! Isla Developer Handoff Example — Rust client using `isla-sdk`.
//!
//! Demonstrates constructing a strongly-typed Live Activity payload ready to
//! send over Isla's local IPC transport (Named Pipe or 127.0.0.1 HTTP/WS).

use isla_sdk::{ActivityPriority, IpcRequest, LiveActivityBuilder};

fn main() {
    let payload = LiveActivityBuilder::new("Exporting Demo Video")
        .subtitle("isla_teaser_4k.mp4")
        .compact("film", "84%")
        .progress(0.84)
        .accent("#FF9F0A")
        .priority(ActivityPriority::Normal)
        .ttl_secs(180)
        .action("reveal", "Show File", Some("folder".into()))
        .action("cancel", "Cancel", Some("x".into()))
        .build();

    let request = IpcRequest::PushActivity {
        token: "<token-issued-after-user-approval>".to_string(),
        payload,
    };

    let json = serde_json::to_string_pretty(&request).expect("valid payload");
    println!("{json}");
}
