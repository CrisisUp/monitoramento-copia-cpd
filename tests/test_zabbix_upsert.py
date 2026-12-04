"""
test_zabbix_upsert.py — provisionamento do Zabbix (configurar_zabbix.py, ADR-009).

Cobre o contrato declarado (itens por tópico, pré-processamento, triggers e
dependências) e a idempotência dos upserts contra uma API simulada.
"""

import json
import os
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
def test_cada_item_le_uma_fonte_assinada():
    assert {i.topico for i in ITENS} == set(cz.fontes()) == set(TOPICOS) | {"ponte"}


@pytest.mark.parametrize("item", [i for i in ITENS if i.topico in TOPICOS], ids=lambda i: i.chave)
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
    chaves = {i.chave for i in ITENS} | {master_key(f) for f in cz.fontes()} | {cz.AGENTE_KEY}
    for trig in TRIGGERS:
        for seg in trigger_expression("h", trig).split("/h/")[1:]:
            conhecida = any(seg.startswith(k + ",") or seg.startswith(k + ")") for k in chaves)
            assert conhecida, f"{trig.slug}: chave desconhecida em {seg[:60]}"


def test_caminho_do_dado_e_a_raiz_da_liveness():
    """Coletor e ponte caídos não podem aparecer como 'dispositivo morto'."""
    por_slug = {t.slug: t for t in TRIGGERS}
    assert por_slug["agente"].depende_de == ()
    assert por_slug["ponte"].depende_de == ("agente",)
    for slug in ("lwt_offline", "sem_heartbeat"):
        assert {"agente", "ponte"} <= set(por_slug[slug].depende_de)


def test_ponte_ignora_quedas_curtas_mas_vence_o_heartbeat():
    trig = next(t for t in TRIGGERS if t.slug == "ponte")
    macros = dict(cz.MACROS)
    assert "nodata({H}/cpd.ponte_emqx,{$PONTE.TEMPO})=1" in trig.expressao
    assert int(macros["{$PONTE.TEMPO}"].rstrip("m")) < int(macros["{$ESP32.SEM_DADOS}"].rstrip("m"))


def test_ambiente_parado_tem_trigger_propria():
    trig = next(t for t in TRIGGERS if t.slug == "sem_ambiente")
    assert f"nodata({{H}}/{master_key('ambiente')}," in trig.expressao


def test_ponte_le_o_estado_publicado_pelo_mosquitto():
    item = next(i for i in ITENS if i.chave == "cpd.ponte_emqx")
    assert cz.fontes()["ponte"] == "$SYS/broker/connection/cpd-ponte-emqx/state"
    assert item.jsonpath is None and item.preprocessing() == []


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


# ---------- HOST DO PRÓPRIO ZABBIX ----------
def _host_servidor(templates, interfaces):
    return [{"hostid": "10084", "parentTemplates": templates, "interfaces": interfaces}]


def test_host_servidor_perde_template_e_interface_do_agent_inexistente(zabbix_mock):
    linux = {"templateid": "10001", "name": "Linux by Zabbix agent"}
    saude = {"templateid": "10047", "name": "Zabbix server health"}
    zabbix_mock.call.side_effect = [
        _host_servidor([linux, saude], [{"interfaceid": "1", "type": "1"}]),
        {"hostids": ["10084"]},
        [{"interfaceid": "0"}],  # itens internos não usam interface
        {"interfaceids": ["1"]},
    ]
    assert cz.ajustar_host_servidor(zabbix_mock) == ["Linux by Zabbix agent"]
    chamadas = [c.args for c in zabbix_mock.call.call_args_list]
    assert chamadas[1] == ("host.update", {"hostid": "10084", "templates_clear": [{"templateid": "10001"}]})
    assert chamadas[3] == ("hostinterface.delete", ["1"])


def test_host_servidor_ja_ajustado_nao_altera_nada(zabbix_mock):
    saude = {"templateid": "10047", "name": "Zabbix server health"}
    zabbix_mock.call.side_effect = [_host_servidor([saude], [])]
    assert cz.ajustar_host_servidor(zabbix_mock) == []
    assert zabbix_mock.call.call_count == 1


def test_host_servidor_mantem_interface_usada_por_item_criado_a_mao(zabbix_mock):
    zabbix_mock.call.side_effect = [
        _host_servidor([], [{"interfaceid": "1", "type": "1"}]),
        [{"interfaceid": "1"}],
    ]
    cz.ajustar_host_servidor(zabbix_mock)
    assert all(c.args[0] != "hostinterface.delete" for c in zabbix_mock.call.call_args_list)


def test_host_servidor_ausente_e_ignorado(zabbix_mock):
    zabbix_mock.call.side_effect = [[]]
    assert cz.ajustar_host_servidor(zabbix_mock) == []


# ---------- ITENS ----------
def test_item_mestre_e_agent_ativo_com_intervalo_zero_e_descarta_reentrega(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"itemids": ["50740"]}]
    assert upsert_master_item(zabbix_mock, "10684", "heartbeat") == "50740"
    metodo, params = zabbix_mock.call.call_args_list[1].args
    assert metodo == "item.create"
    assert params["type"] == cz.ITEM_AGENT_ACTIVE and params["delay"] == "0"
    assert params["key_"].startswith("mqtt.get[")
    assert params["preprocessing"] == [cz._pp(PP_DISCARD_UNCHANGED)], "reentrega de retida tem de ser descartada"


def test_item_sem_preprocessing_nao_envia_lista_vazia(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"itemids": ["1"]}]
    ponte = next(i for i in ITENS if i.chave == "cpd.ponte_emqx")
    upsert_dependent_item(zabbix_mock, "10684", "50740", ponte)
    assert "preprocessing" not in zabbix_mock.call.call_args_list[1].args[1]


def test_disponibilidade_do_agente_e_item_interno(zabbix_mock):
    zabbix_mock.call.side_effect = [[], {"itemids": ["7"]}]
    cz.upsert_agent_availability_item(zabbix_mock, "10684")
    params = zabbix_mock.call.call_args_list[1].args[1]
    assert params["key_"] == cz.AGENTE_KEY and params["type"] == cz.ITEM_INTERNAL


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


# ---------- MACROS ----------
def test_macro_ajustavel_pelo_ambiente(monkeypatch):
    assert cz.macro_env("{$TEMP.CRITICO}") == "ZBX_TEMP_CRITICO"
    monkeypatch.setenv("ZBX_TEMP_CRITICO", "30")
    assert cz._macro("{$TEMP.CRITICO}", "32") == ("{$TEMP.CRITICO}", "30")
    monkeypatch.setenv("ZBX_TEMP_CRITICO", "  ")
    assert cz._macro("{$TEMP.CRITICO}", "32") == ("{$TEMP.CRITICO}", "32")


def test_padroes_de_clima_seguem_os_limiares_do_firmware():
    """Os limiares padrão são os que o firmware envia em /ambiente (limiares)."""
    limiares = json.loads((FIXTURES / "ambiente__normal.json").read_text(encoding="utf-8"))["limiares"]
    padroes = {nome: valor for nome, valor in cz.MACROS}
    if any(cz.macro_env(nome) in os.environ for nome, _ in cz.MACROS):
        pytest.skip("macros ajustadas pelo ambiente")
    assert float(padroes["{$TEMP.ALERTA}"]) == limiares["t_alert"]
    assert float(padroes["{$TEMP.CRITICO}"]) == limiares["t_crit"]
    assert float(padroes["{$UMID.ALERTA}"]) == limiares["u_alert"]
    assert float(padroes["{$UMID.CRITICO}"]) == limiares["u_crit"]
