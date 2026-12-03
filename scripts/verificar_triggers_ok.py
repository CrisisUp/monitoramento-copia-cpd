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


def main() -> int:
    url = os.environ.get("ZABBIX_URL", "http://cpd-zabbix-web:8080/api_jsonrpc.php")
    user = os.environ.get("ZABBIX_USER", "Admin")
    password = os.environ.get("ZABBIX_PASS", "zabbix")
    raw_triggers = os.environ.get("ZABBIX_TRIGGERS", "25233 25232 25231")
    trigger_ids = [t.strip() for t in raw_triggers.replace(",", " ").split() if t.strip()]

    if not trigger_ids:
        print("[FAIL] Nenhuma trigger informada em ZABBIX_TRIGGERS")
        return 1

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
                "triggerids": trigger_ids,
                "sortfield": "triggerid",
            },
            "id": 2,
        },
        auth=token,
    )

    by_id = {str(item["triggerid"]): item for item in triggers}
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
