#!/usr/bin/env python3
import json
import os
import sys
import urllib.request


def rpc(url: str, payload: dict, auth: str | None = None):
    headers = {"Content-Type": "application/json-rpc"}
    if auth:
        headers["Authorization"] = f"Bearer {auth}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if "error" in data:
        raise RuntimeError(f"Zabbix RPC error: {data['error']}")
    return data["result"]


def api_url(base: str) -> str:
    """Aceita a raiz do frontend ou o endpoint completo (como configurar_zabbix.py)."""
    base = base.strip().rstrip("/")
    if base.endswith("/api_jsonrpc.php"):
        return base
    return f"{base}/api_jsonrpc.php"


def main() -> int:
    url = api_url(os.environ.get("ZABBIX_URL", "http://localhost:8080"))
    user = os.environ.get("ZABBIX_USER", "Admin")
    # ZABBIX_PASSWORD, como nos outros scripts; ZABBIX_PASS ainda é aceito.
    password = os.environ.get("ZABBIX_PASSWORD") or os.environ.get("ZABBIX_PASS", "zabbix")
    # Padrão: todas as triggers do host. ZABBIX_TRIGGERS (IDs) restringe a lista.
    raw_triggers = os.environ.get("ZABBIX_TRIGGERS", "")
    trigger_ids = [t.strip() for t in raw_triggers.replace(",", " ").split() if t.strip()]
    host = os.environ.get("ZABBIX_HOST", "esp32-rack-01")

    token = rpc(
        url,
        {
            "jsonrpc": "2.0",
            "method": "user.login",
            "params": {"username": user, "password": password},
            "id": 1,
        },
    )

    triggers = rpc(
        url,
        {
            "jsonrpc": "2.0",
            "method": "trigger.get",
            "params": {
                "output": ["triggerid", "description", "value"],
                **({"triggerids": trigger_ids} if trigger_ids else {"host": host}),
                "sortfield": "triggerid",
            },
            "id": 2,
        },
        auth=token,
    )

    by_id = {str(item["triggerid"]): item for item in triggers}
    if not trigger_ids:
        trigger_ids = list(by_id)
        if not trigger_ids:
            print(f"[FAIL] Nenhuma trigger encontrada no host {host}")
            return 1
    failed = False

    for tid in trigger_ids:
        item = by_id.get(tid)
        if not item:
            print(f"[FAIL] Trigger {tid}: nao encontrada")
            failed = True
            continue
        val = str(item.get("value"))
        desc = item.get("description", "")
        if val == "0":
            print(f"[OK]   Trigger {tid} ({desc}): value=0 (OK)")
        else:
            print(f"[FAIL] Trigger {tid} ({desc}): value={val} (nao esta em OK)")
            failed = True

    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
