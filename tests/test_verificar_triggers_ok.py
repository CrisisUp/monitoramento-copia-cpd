import importlib.util
from pathlib import Path


def _load_module():
    script_path = Path(__file__).resolve().parents[1] / "scripts" / "verificar_triggers_ok.py"
    spec = importlib.util.spec_from_file_location("verificar_triggers_ok", script_path)
    module = importlib.util.module_from_spec(spec)
    assert spec is not None and spec.loader is not None
    spec.loader.exec_module(module)
    return module


def _configure_env(monkeypatch, triggers: str = "25233 25232 25231"):
    monkeypatch.setenv("ZABBIX_URL", "http://cpd-zabbix-web:8080/api_jsonrpc.php")
    monkeypatch.setenv("ZABBIX_USER", "Admin")
    monkeypatch.setenv("ZABBIX_PASSWORD", "zabbix")
    monkeypatch.setenv("ZABBIX_TRIGGERS", triggers)


def test_triggers_em_ok_retorna_zero(monkeypatch, capsys):
    mod = _load_module()
    _configure_env(monkeypatch, "25233 25232 25231")

    def fake_rpc(_url, payload, auth=None):
        if payload["method"] == "user.login":
            return "fake-token"
        if payload["method"] == "trigger.get":
            return [
                {"triggerid": "25231", "description": "Invasao fisica", "value": "0"},
                {"triggerid": "25232", "description": "Porta aberta", "value": "0"},
                {"triggerid": "25233", "description": "Temperatura critica", "value": "0"},
            ]
        raise AssertionError(f"Metodo inesperado: {payload['method']}")

    monkeypatch.setattr(mod, "rpc", fake_rpc)

    rc = mod.main()
    captured = capsys.readouterr()

    assert rc == 0
    assert "[OK]   Trigger 25233" in captured.out
    assert "[OK]   Trigger 25232" in captured.out
    assert "[OK]   Trigger 25231" in captured.out
    assert "[FAIL]" not in captured.out


def test_trigger_em_problema_retorna_um(monkeypatch, capsys):
    mod = _load_module()
    _configure_env(monkeypatch, "25233 25232")

    def fake_rpc(_url, payload, auth=None):
        if payload["method"] == "user.login":
            return "fake-token"
        if payload["method"] == "trigger.get":
            return [
                {"triggerid": "25232", "description": "Porta aberta", "value": "0"},
                {"triggerid": "25233", "description": "Temperatura critica", "value": "1"},
            ]
        raise AssertionError(f"Metodo inesperado: {payload['method']}")

    monkeypatch.setattr(mod, "rpc", fake_rpc)

    rc = mod.main()
    captured = capsys.readouterr()

    assert rc == 1
    assert "[OK]   Trigger 25232" in captured.out
    assert "[FAIL] Trigger 25233 (Temperatura critica): value=1 (nao esta em OK)" in captured.out


def test_trigger_ausente_retorna_um(monkeypatch, capsys):
    mod = _load_module()
    _configure_env(monkeypatch, "25233 99999")

    def fake_rpc(_url, payload, auth=None):
        if payload["method"] == "user.login":
            return "fake-token"
        if payload["method"] == "trigger.get":
            return [
                {"triggerid": "25233", "description": "Temperatura critica", "value": "0"},
            ]
        raise AssertionError(f"Metodo inesperado: {payload['method']}")

    monkeypatch.setattr(mod, "rpc", fake_rpc)

    rc = mod.main()
    captured = capsys.readouterr()

    assert rc == 1
    assert "[OK]   Trigger 25233" in captured.out
    assert "[FAIL] Trigger 99999: nao encontrada" in captured.out


def test_sem_ids_verifica_todas_as_triggers_do_host(monkeypatch, capsys):
    mod = _load_module()
    _configure_env(monkeypatch, "")
    monkeypatch.setenv("ZABBIX_HOST", "esp32-rack-01")
    pedidos = []

    def fake_rpc(_url, payload, auth=None):
        if payload["method"] == "user.login":
            return "fake-token"
        pedidos.append(payload["params"])
        return [
            {"triggerid": "1", "description": "Sem heartbeat", "value": "0"},
            {"triggerid": "2", "description": "Porta aberta", "value": "1"},
        ]

    monkeypatch.setattr(mod, "rpc", fake_rpc)
    assert mod.main() == 1
    assert pedidos[0]["host"] == "esp32-rack-01" and "triggerids" not in pedidos[0]
    out = capsys.readouterr().out
    assert "[OK]   Trigger 1" in out and "[FAIL] Trigger 2" in out


def test_url_aceita_raiz_ou_endpoint():
    mod = _load_module()
    assert mod.api_url("http://localhost:8080") == "http://localhost:8080/api_jsonrpc.php"
    assert mod.api_url("http://localhost:8080/") == "http://localhost:8080/api_jsonrpc.php"
    assert mod.api_url("http://h:8080/api_jsonrpc.php") == "http://h:8080/api_jsonrpc.php"
