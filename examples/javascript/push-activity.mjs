/**
 * Isla Developer Handoff Example — Zero-dependency JavaScript/Node client.
 * Demonstrates registering a 3rd-party app and pushing a Live Activity to Isla Notch.
 */

const ISLA_IPC_URL = "http://127.0.0.1:47821/ipc";

async function sendIpc(body) {
  const res = await fetch(ISLA_IPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json();
}

async function main() {
  // 1. Register your app (triggers one-time user Allow/Deny prompt inside Isla Notch)
  const reg = await sendIpc({
    op: "register",
    app_id: "dev.example.build-watcher",
    display_name: "Build Watcher",
    description: "Shows live compilation progress inside Isla Notch",
  });

  if (reg.status !== "registered") {
    console.log("Awaiting user approval in Isla Notch:", reg);
    return;
  }

  // 2. Push a Live Activity with progress & interactive actions
  const result = await sendIpc({
    op: "push_activity",
    token: reg.token,
    payload: {
      priority: "normal",
      title: "Building Production Bundle",
      subtitle: "vite build — 142/200 modules",
      compact_leading: "package",
      compact_trailing: "71%",
      progress: 0.71,
      accent_color: "#0A84FF",
      ttl_secs: 120,
      actions: [
        { id: "open_logs", label: "Logs", icon: "terminal" },
        { id: "cancel", label: "Cancel", icon: "x" },
      ],
    },
  });

  console.log("Live Activity pushed:", result);
}

main().catch(console.error);
