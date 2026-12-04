"""
test_zabbix_upsert.py — provisionamento do Zabbix (configurar_zabbix.py, ADR-009).

Cobre o contrato declarado (itens por tópico, pré-processamento, triggers e
dependências) e a idempotência dos upserts contra uma API simulada.
"""

import json
from pathlib import Path
from unittest.mock import MagicMock

import pytest

import configurar_zabbix as cz
from configurar_zabbix import (
    ITENS,
    PP_BOOL_TO_DEC,
    PP_DISCARD_UNCHANGED,
    PP_IN_RANGE,
    PP_JSONPATH,
    SEV_HIGH,
    TOPICOS,
    TRIGGERS,
    VT_FLOAT,
    VT_TEXT,
    VT_UNSIGNED,
    Item,
    master_key,
    trigger_expression,
    upsert_dependent_item,
    upsert_group,
    upsert_host,
    upsert_master_item,
    upsert_triggers,
)

FIXTURES = Path(__file__).parent / "fixtures" / "firmware"


def _fixtures_do_topico(topico: str):
    prefixo = topico.replace("/", "_") if topico != "status/lwt" else "lwt"
    return [json.loads(p.read_text(encoding="utf-8")) for p in FIXTURES.glob(f"{prefixo}__*.json")]


# ---------- CONTRATO ----------
def test_cada_item_le_um_topico_do_firmware():
    assert {i.topico for i in ITENS} == set(TOPICOS)


@pytest.mark.parametrize("item", ITENS, ids=lambda i: i.chave)
def test_campo_do_item_existe_nos_payloads_reais(item):
    """O JSONPath de cada item aponta para um campo que o firmware envia."""
    campo = item.jsonpath.removeprefix("$.")
    payloads = _fixtures_do_topico(item.topico)
    assert payloads, f"sem fixtures para o tópico {item.topico}"
    assert all(campo in p for p in payloads), f"{campo} ausente em algum payload de {item.topico}"


def test_clima_vem_do_topico_ambiente_e_nao_do_status():
    por_chave = {i.chave: i for i in ITENS}
    for chave in ("esp32.temp", "esp32.umid"):
        assert por_chave[chave].topico == "ambiente"


@pytest.mark.parametrize("chave", ["esp32.porta", "esp32.ativo", "esp32.luz", "esp32.sensor_dht_ok"])
def test_booleans_viram_0_1(chave):
    item = next(i for i in ITENS if i.chave == chave)
    tipos = [p["type"] for p in item.preprocessing()]
    assert item.value_type == VT_UNSIGNED
    assert tipos[:2] == [PP_JSONPATH, PP_BOOL_TO_DEC]


@pytest.mark.parametrize("chave", ["esp32.temp", "esp32.umid"])
def test_leitura_invalida_do_dht_e_descartada(chave):
    """-999 antes da primeira leitura válida não pode virar dado."""
    item = next(i for i in ITENS if i.chave == chave)
    faixa = next(p for p in item.preprocessing() if p["type"] == PP_IN_RANGE)
    minimo, maximo = (float(x) for x in faixa["params"].split("\n"))
    assert not minimo <= -999.0 <= maximo
    assert faixa["error_handler"] == cz.ERR_DISCARD


def test_distancia_nula_e_descartada():
    item = next(i for i in ITENS if i.chave == "esp32.distancia")
    assert all(p["error_handler"] == cz.ERR_DISCARD for p in item.preprocessing())


def test_porta_descarta_repetidos_para_nodata_medir_tempo_aberta():
    item = next(i for i in ITENS if i.chave == "esp32.porta")
    assert item.preprocessing()[-1]["type"] == PP_DISCARD_UNCHANGED


def test_master_key_usa_sessao_e_topico():
    assert master_key("status/lwt", base="publico/rack_x", sessao="cpd") == \
        'mqtt.get[cpd,"publico/rack_x/status/lwt"]'


# ---------- TRIGGERS ----------
def test_triggers_referenciam_apenas_itens_do_contrato():
    chaves = {i.chave for i in ITENS}
    for trig in TRIGGERS:
        expr = trigger_expression("h", trig)
        usadas = {seg.split(",")[0].split(")")[0] for seg in expr.split("/h/")[1:]}
        assert usadas <= chaves, f"{trig.slug} usa {usadas - chaves}"


def test_dependencias_apontam_para_triggers_anteriores():
    vistos = set()
    for trig in TRIGGERS:
        assert set(trig.depende_de) <= vistos, trig.slug
        vistos.add(trig.slug)


def test_triggers_de_seguranca_e_clima_dependem_da_liveness():
    for trig in TRIGGERS:
        if trig.servico != "conectividade":
            assert {"lwt_offline", "sem_heartbeat"} <= set(trig.depende_de), trig.slug


def test_porta_compara_com_boolean_convertido():
    porta = next(t for t in TRIGGERS if t.slug == "porta")
    assert "esp32.porta)=1" in porta.expressao
    assert "ABERTA" not in porta.expressao


def _api_triggers(existentes=None):
    existentes = existentes or {}
    api = MagicMock()
    contador = {"n": 30000}

    def side_effect(method, params=None):
        if method == "trigger.get":
            return [{"triggerid": tid, "description": d} for d, tid in existentes.items()]
        if method == "trigger.create":
            contador["n"] += 1
            return {"triggerids": [str(contador["n"])]}
        return {}

    api.call.side_effect = side_effect
    return api


def _chamadas(api, metodo):
    return [c.args[1] for c in api.call.call_args_list if c.args[0] == metodo]


def test_upsert_triggers_cria_todas_com_dependencias_resolvidas():
    api = _api_triggers()
    ids = upsert_triggers(api, "10684", "esp32-rack-01")
    criadas = {c["description"]: c for c in _chamadas(api, "trigger.create")}
    assert len(criadas) == len(TRIGGERS)
    invasao = criadas["[esp32-rack-01] Invasão ou emergência no rack"]
    assert invasao["priority"] == SEV_HIGH
    assert invasao["dependencies"] == [{"triggerid": ids["lwt_offline"]}, {"triggerid": ids["sem_heartbeat"]}]
    assert "/esp32-rack-01/esp32.estado" in invasao["expression"]


def test_upsert_triggers_atualiza_existentes_e_remove_as_fora_do_contrato():
    temp = "[esp32-rack-01] Temperatura crítica acima de {$TEMP.CRITICO}°C"
    antiga = "[esp32-rack-01] Botão de pânico acionado"
    api = _api_triggers({temp: "25233", antiga: "25228"})
    upsert_triggers(api, "10684", "esp32-rack-01")
    assert [u["triggerid"] for u in _chamadas(api, "trigger.update")] == ["25233"]
    assert len(_chamadas(api, "trigger.create")) == len(TRIGGERS) - 1
    assert _chamadas(api, "trigger.delete") == [["25228"]]


# ---------- GRUPO / HOST ----------
def test_upsert_group_cria_se_nao_existe(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"groupids": ["42"]}]
    assert upsert_group(zabbix_mock, "CPD") == "42"
    assert zabbix_mock.call.call_args_list[1].args[0] == "hostgroup.create"


def test_upsert_group_nao_duplica(zabbix_mock):
    zabbix_mock.call.side_effect = [[{"groupid": "42"}]]
    assert upsert_group(zabbix_mock, "CPD") == "42"
    assert zabbix_mock.call.call_count == 1


def test_upsert_host_cria_sem_interface(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"hostids": ["10684"]}]
    assert upsert_host(zabbix_mock, "esp32-rack-01", "Rack", "42") == "10684"
    metodo, params = zabbix_mock.call.call_args_list[1].args
    assert metodo == "host.create" and params["interfaces"] == []


def test_upsert_host_atualiza_se_existe(zabbix_mock):
    zabbix_mock.call.side_effect = [[{"hostid": "10684"}], {}]
    upsert_host(zabbix_mock, "esp32-rack-01", "Rack", "42")
    assert zabbix_mock.call.call_args_list[1].args[0] == "host.update"


def test_hosts_obsoletos_sao_removidos(zabbix_mock):
    zabbix_mock.call.side_effect = [[{"hostid": "10683", "host": "esp32-porta-01"}], {}]
    assert cz.delete_obsolete_hosts(zabbix_mock, ["esp32-porta-01", "esp32-cpd"]) == ["esp32-porta-01"]
    assert zabbix_mock.call.call_args_list[1].args == ("host.delete", ["10683"])


# ---------- ITENS ----------
def test_item_mestre_e_agent_ativo_com_intervalo_zero(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"itemids": ["50740"]}]
    assert upsert_master_item(zabbix_mock, "10684", "heartbeat") == "50740"
    metodo, params = zabbix_mock.call.call_args_list[1].args
    assert metodo == "item.create"
    assert params["type"] == cz.ITEM_AGENT_ACTIVE and params["delay"] == "0"
    assert params["key_"].startswith("mqtt.get[")
    assert "preprocessing" not in params


@pytest.mark.parametrize("item,trends", [
    (Item("t", "k", "ambiente", "$.temp_c", VT_FLOAT), "365d"),
    (Item("t", "k", "status", "$.estado", VT_TEXT), "0"),
    (Item("t", "k", "status", "$.porta", VT_UNSIGNED, boolean=True), "0"),
    (Item("t", "k", "status", "$.invasoes", VT_UNSIGNED), "365d"),
])
def test_trends_por_tipo(zabbix_mock, item, trends):
    zabbix_mock.call.side_effect = [[], {"itemids": ["1"]}]
    upsert_dependent_item(zabbix_mock, "10684", "50740", item)
    assert zabbix_mock.call.call_args_list[1].args[1]["trends"] == trends


def test_update_nao_envia_campos_imutaveis(zabbix_mock):
    zabbix_mock.call.side_effect = [[{"itemid": "1", "type": "18", "master_itemid": "50740"}], {}]
    upsert_dependent_item(zabbix_mock, "10684", "50740", ITENS[0])
    metodo, params = zabbix_mock.call.call_args_list[1].args
    assert metodo == "item.update"
    assert not {"hostid", "master_itemid", "type", "key_"} & params.keys()


def test_item_com_outro_mestre_e_recriado(zabbix_mock):
    """Migração do external check: o item antigo é apagado e criado no mestre novo."""
    zabbix_mock.call.side_effect = [
        [{"itemid": "1", "type": "18", "master_itemid": "999"}], {}, {"itemids": ["2"]},
    ]
    assert upsert_dependent_item(zabbix_mock, "10684", "50740", ITENS[0]) == "2"
    metodos = [c.args[0] for c in zabbix_mock.call.call_args_list]
    assert metodos == ["item.get", "item.delete", "item.create"]
    assert zabbix_mock.call.call_args_list[2].args[1]["master_itemid"] == "50740"


def test_prune_remove_so_o_que_esta_fora_do_contrato(zabbix_mock):
    zabbix_mock.call.side_effect = [
        [{"itemid": "1", "key_": "esp32.temp"}, {"itemid": "9", "key_": 'mqtt_status.sh["x"]'}], {},
    ]
    assert cz.prune_items(zabbix_mock, "10684", ["esp32.temp"]) == ['mqtt_status.sh["x"]']
    assert zabbix_mock.call.call_args_list[1].args == ("item.delete", ["9"])


# ---------- SERVICES / URL ----------
def test_upsert_services_and_sla_cria_arvore_e_sla():
    api = MagicMock()
    api.call.side_effect = [
        [], {"serviceids": ["10"]},
        [], {"serviceids": ["11"]},
        [], {"serviceids": ["12"]},
        [], {"serviceids": ["13"]},
        [], {"slaids": ["1"]},
    ]
    cz.upsert_services_and_sla(api)
    metodos = [c.args[0] for c in api.call.call_args_list]
    assert metodos.count("service.create") == 4
    sla = _chamadas(api, "sla.create")[0]
    assert sla["slo"] == 99.9
    assert sla["service_tags"] == [{"tag": "cpd", "operator": 0, "value": "core"}]


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("http://localhost:8080", "http://localhost:8080"),
        ("http://localhost:8080/", "http://localhost:8080"),
        ("http://localhost:8080/api_jsonrpc.php", "http://localhost:8080"),
        ("http://localhost:8080/api_jsonrpc.php/", "http://localhost:8080"),
        ("https://zabbix.cpd.local/zabbix/api_jsonrpc.php", "https://zabbix.cpd.local/zabbix"),
        ("", "http://localhost:8080"),
    ],
)
def test_normalize_zabbix_url(raw, expected):
    assert cz._normalize_zabbix_url(raw) == expected
