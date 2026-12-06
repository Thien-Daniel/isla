"""
Isla Developer Handoff Example — Zero-dependency Python (stdlib only) client.
Push any long-running task (ML training, download, render) straight into Isla Notch.
"""

import json
import urllib.request

ISLA_IPC_URL = "http://127.0.0.1:47821/ipc"


def send_ipc(payload: dict) -> dict:
    req = urllib.request.Request(
        ISLA_IPC_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=3) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> None:
    reg = send_ipc({
        "op": "register",
        "app_id": "dev.example.ml-trainer",
        "display_name": "Model Trainer",
        "description": "Displays epoch progress and loss inside Isla Notch",
    })

    if reg.get("status") != "registered":
        print("Waiting for approval inside Isla Notch:", reg)
        return

    res = send_ipc({
        "op": "push_activity",
        "token": reg["token"],
        "payload": {
            "priority": "normal",
            "title": "Fine-tuning Model",
            "subtitle": "Epoch 3/5 · loss 0.142",
            "compact_leading": "cpu",
            "compact_trailing": "60%",
            "progress": 0.60,
            "accent_color": "#30D158",
            "ttl_secs": 300,
            "actions": [
                {"id": "pause", "label": "Pause", "icon": "pause"},
            ],
        },
    })
    print("Pushed to Isla:", res)


if __name__ == "__main__":
    main()
