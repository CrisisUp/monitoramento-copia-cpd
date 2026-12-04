import json
from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

import scripts.suite_testes_rack as suite


def test_export_e2e_report_pass_calculates_recovery_and_writes_latest(tmp_path, monkeypatch):
    monkeypatch.setattr(suite, "REPORT_DIR", tmp_path)
    started = datetime(2026, 11, 26, 12, 0, 0, tzinfo=timezone.utc)

    problems = [
        {"objectid": "25232", "eventid": "4101", "clock": "1764158405", "name": "Temperatura Crítica"},
        {"objectid": "25235", "eventid": "4102", "clock": "1764158410", "name": "Porta Aberta"},
    ]
    recoveries = [
        {"objectid": "25232", "eventid": "4103", "clock": "1764158412", "name": "Temperatura Crítica"},
        {"objectid": "25235", "eventid": "4104", "clock": "1764158418", "name": "Porta Aberta"},
    ]

    report_path = suite.export_e2e_report(
        started_at_utc=started,
        trigger_ids=["25232", "25235", "25236"],
        problems=problems,
        recoveries=recoveries,
        status="PASS",
    )

    latest_path = tmp_path / "e2e_latest.json"
    assert report_path.exists()
    assert latest_path.exists()

    data = json.loads(latest_path.read_text(encoding="utf-8"))
    assert data["schema_version"] == "1.0"
    assert data["status"] == "PASS"
    assert data["error"] is None
    assert data["summary"] == {"total_triggers": 3, "passed": 2, "failed": 1}

    by_id = {item["triggerid"]: item for item in data["triggers"]}
    assert by_id["25232"]["problem_eventid"] == "4101"
    assert by_id["25232"]["ok_eventid"] == "4103"
    assert by_id["25232"]["recovery_seconds"] == 7
    assert by_id["25235"]["recovery_seconds"] == 8
    assert by_id["25236"]["recovery_seconds"] is None


def test_export_e2e_report_fail_records_error_message(tmp_path, monkeypatch):
    monkeypatch.setattr(suite, "REPORT_DIR", tmp_path)
    started = datetime(2026, 11, 26, 12, 10, 0, tzinfo=timezone.utc)

    report_path = suite.export_e2e_report(
        started_at_utc=started,
        trigger_ids=["25232"],
        problems=[],
        recoveries=[],
        status="FAIL",
        error_message="Timeout aguardando trigger 25232",
    )

    data = json.loads(report_path.read_text(encoding="utf-8"))
    assert data["status"] == "FAIL"
    assert data["error"] == "Timeout aguardando trigger 25232"
    assert data["summary"] == {"total_triggers": 1, "passed": 0, "failed": 1}


def _api_com_triggers(host="esp32-rack-01"):
    api = MagicMock()
    api.call.return_value = [
        {"triggerid": str(100 + i), "description": suite.cz.trigger_description(host, t)}
        for i, t in enumerate(suite.cz.TRIGGERS)
    ]
    return api


def test_triggers_sao_resolvidas_pelo_nome_do_provisionamento():
    ids = suite.resolver_triggers(_api_com_triggers())
    assert set(ids) == {t.slug for t in suite.cz.TRIGGERS}
    assert ids[suite.cz.TRIGGERS[0].slug] == "100"


def test_trigger_ausente_falha_com_mensagem_clara():
    api = _api_com_triggers()
    api.call.return_value = api.call.return_value[1:]
    with pytest.raises(RuntimeError, match="make setup-triggers"):
        suite.resolver_triggers(api)


def test_cenarios_cobrem_todas_as_triggers_criticas():
    cobertas = {s for c in suite.CENARIOS for s in c.slugs}
    # alerta: suprimidas pela crítica; agente/ponte: exigem derrubar containers
    criticas = {t.slug for t in suite.cz.TRIGGERS
                if "alerta" not in t.slug and t.slug not in {"agente", "ponte"}}
    assert criticas <= cobertas


def test_fixture_carimba_ts_novo_para_nao_ser_descartada_como_reentrega():
    a, b = suite.fixture("ambiente__normal"), suite.fixture("ambiente__normal")
    assert a["ts"] != b["ts"] and a["time_source"] == "NTP"
    assert "ts" not in suite.fixture("lwt__online")


def test_cenarios_publicam_apenas_fixtures_existentes(monkeypatch):
    publicados = []
    monkeypatch.setattr(suite, "publish_mqtt", lambda t, p, retain=False: publicados.append((t, p)))
    sim = suite.SimuladorFirmware(publicar=lambda t, p, retain=False: publicados.append((t, p)))
    ctx = suite.Contexto(MagicMock(), sim)
    for c in suite.CENARIOS:
        c.provocar(ctx)
        c.normalizar(ctx)
    assert {t for t, _ in publicados} <= {"status", "ambiente", "heartbeat", "status/lwt"}


def test_selecionar_cenarios():
    assert [c.nome for c in suite.selecionar_cenarios("porta, invasao")] == ["invasao", "porta"]
    assert suite.selecionar_cenarios("") == suite.CENARIOS
    with pytest.raises(ValueError):
        suite.selecionar_cenarios("inexistente")


def test_simulador_publica_heartbeat_e_ambiente_e_pausa():
    publicados = []
    sim = suite.SimuladorFirmware(intervalo=0.05, publicar=lambda t, p, retain=False: publicados.append(t))
    sim.start()
    import time
    time.sleep(0.12)
    sim.ativo.clear()
    time.sleep(0.06)
    n = len(publicados)
    time.sleep(0.12)
    sim.parar()
    assert {"heartbeat", "ambiente"} <= set(publicados)
    assert len(publicados) == n, "publicou com o simulador pausado"


def test_main_restaura_retidas_quando_cenario_falha(tmp_path, monkeypatch):
    monkeypatch.setattr(suite, "REPORT_DIR", tmp_path)
    monkeypatch.setattr(suite, "ZabbixClient", lambda *a, **k: _api_com_triggers())
    monkeypatch.setattr(suite, "snapshot_retidos", lambda: {"status": '{"antigo":1}', "ambiente": None})
    restaurado = []
    monkeypatch.setattr(suite, "restaurar_retidos", lambda snap: restaurado.append(snap))
    monkeypatch.setattr(suite, "SimuladorFirmware", lambda: MagicMock())
    monkeypatch.setattr(suite, "preparar", lambda ctx, ids: None)

    def falha(*a, **k):
        raise TimeoutError("Timeout simulado")

    monkeypatch.setattr(suite, "executar", falha)
    assert suite.main() == 1
    assert restaurado == [{"status": '{"antigo":1}', "ambiente": None}]
    data = json.loads((tmp_path / "e2e_latest.json").read_text(encoding="utf-8"))
    assert data["status"] == "FAIL" and "Timeout simulado" in data["error"]


def test_main_nao_publica_nada_se_login_falha(tmp_path, monkeypatch):
    monkeypatch.setattr(suite, "REPORT_DIR", tmp_path)
    api = MagicMock()
    api.login.side_effect = RuntimeError("Credenciais inválidas")
    monkeypatch.setattr(suite, "ZabbixClient", lambda *a, **k: api)
    publicados = []
    monkeypatch.setattr(suite, "publish_mqtt", lambda *a, **k: publicados.append(a))
    monkeypatch.setattr(suite, "snapshot_retidos", lambda: publicados.append("snapshot"))
    assert suite.main() == 1
    assert publicados == []


def test_pareia_pelo_r_eventid_quando_a_trigger_dispara_de_novo(tmp_path, monkeypatch):
    """Caso real: /ambiente resolvido (170) e disparado de novo no fim do teste (171).
    Sem parear, o relatório usava 171 e 170 e mostrava rec=-120s."""
    monkeypatch.setattr(suite, "REPORT_DIR", tmp_path)
    problems = [
        {"objectid": "25246", "eventid": "150", "clock": "1000", "r_eventid": "170", "name": "Sem /ambiente"},
        {"objectid": "25246", "eventid": "171", "clock": "1300", "r_eventid": "0", "name": "Sem /ambiente"},
    ]
    recoveries = [{"objectid": "25246", "eventid": "170", "clock": "1180", "name": "Sem /ambiente"}]
    suite.export_e2e_report(datetime.now(timezone.utc), ["25246"], problems, recoveries, "PASS")
    t = json.loads((tmp_path / "e2e_latest.json").read_text(encoding="utf-8"))["triggers"][0]
    assert (t["problem_eventid"], t["ok_eventid"], t["recovery_seconds"]) == ("150", "170", 180)


def test_problem_ainda_aberto_nao_conta_como_recuperado():
    p = {"objectid": "1", "eventid": "10", "clock": "100", "r_eventid": "0"}
    ok_de_antes = {"objectid": "1", "eventid": "5", "clock": "50"}
    assert suite.parear_eventos("1", [p], [ok_de_antes]) == (p, None)
