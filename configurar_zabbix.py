#!/usr/bin/env python3
"""
configurar_zabbix.py — único dono da configuração do Zabbix 7.0 (ADR-009, D5).

Provisiona de forma idempotente o host do rack a partir do contrato do firmware
real (ADR-009, D1/D2):

- 4 itens mestres ``mqtt.get`` (Zabbix agent 2, checagem ativa) que ASSINAM os
  tópicos ``<base>/{ambiente,status,heartbeat,status/lwt}`` no broker local via
  mTLS (sessão ``cpd`` em ``zabbix/agent2/mqtt-cpd.conf``);
- itens dependentes extraídos por JSONPath, com ``Boolean to decimal`` para os
  campos boolean e descarte das leituras inválidas do DHT22 (``-999``);
- triggers de liveness (heartbeat + LWT), segurança e clima, com dependências;
- remoção do que não pertence ao contrato: itens/triggers antigos do host e os
  hosts obsoletos (``esp32-porta-01``, ``esp32-cpd``).

Regras observadas na API do Zabbix 7.0:
- Em ``item.update``, NÃO enviar ``hostid``, ``master_itemid`` nem ``type``: se
  um desses mudar, o item é apagado e recriado.
- ``trends`` > 0 só é válido para float (``value_type=0``).
- Expressões de trigger na sintaxe 7.0 (``func(/host/key,param)``).

Uso:
    python configurar_zabbix.py
"""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass, field
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

import requests
from dotenv import load_dotenv

load_dotenv()


def _normalize_zabbix_url(raw_url: str) -> str:
    """Normaliza ZABBIX_URL para a raiz (sem barra final nem /api_jsonrpc.php)."""
    cleaned = raw_url.strip().rstrip("/")
    if cleaned.endswith("/api_jsonrpc.php"):
        cleaned = cleaned[: -len("/api_jsonrpc.php")].rstrip("/")
    return cleaned or "http://localhost:8080"


ZABBIX_URL = _normalize_zabbix_url(os.getenv("ZABBIX_URL", "http://localhost:8080"))
ZABBIX_USER = os.getenv("ZABBIX_USER", "Admin")
ZABBIX_PASSWORD = os.getenv("ZABBIX_PASSWORD", "zabbix")
API_URL = f"{ZABBIX_URL}/api_jsonrpc.php"

HOST_GROUP = os.getenv("ESP32_HOST_GROUP", "CPD")
RACK_HOST = os.getenv("ESP32_RACK_HOST", "esp32-rack-01")
RACK_VISIBLE = os.getenv("ESP32_RACK_VISIBLE", "Rack 01 CPD")
# Tópicos do firmware como chegam ao broker local pela ponte (ADR-009, D4).
MQTT_TOPIC_BASE = os.getenv("MQTT_TOPIC_BASE", "publico/rack_monitor_ABCD1234").rstrip("/")
# Sessão definida em zabbix/agent2/mqtt-cpd.conf (URL + certificados mTLS).
MQTT_SESSION = os.getenv("ZBX_MQTT_SESSION", "cpd")
EXPORT_FILE = "zabbix/template_esp32_rack_01.yaml"
OBSOLETE_HOSTS = [h for h in os.getenv("ZBX_HOSTS_OBSOLETOS", "esp32-porta-01,esp32-cpd").split(",") if h]
# Host que o Zabbix cria para monitorar a si mesmo. O template "Linux by Zabbix
# agent" espera um agent passivo em 127.0.0.1:10050 dentro do container do
# servidor, que a imagem oficial não tem: "agent is not available" permanente.
# A máquina já é medida pelo node-exporter e pelo cAdvisor (Prometheus); fica só
# a saúde interna do Zabbix ("Zabbix server health", itens internos).
SERVER_HOST = os.getenv("ZBX_SERVER_HOST_NAME", "Zabbix server")
SERVER_TEMPLATES_SEM_AGENTE = ("Linux by Zabbix agent",)

# value_type
VT_FLOAT = 0
VT_TEXT = 4
VT_UNSIGNED = 3

# item.type
ITEM_AGENT_ACTIVE = 7
ITEM_DEPENDENT = 18
ITEM_INTERNAL = 5

# Severidades
SEV_INFO = 1
SEV_WARNING = 2
SEV_AVERAGE = 3
SEV_HIGH = 4
SEV_DISASTER = 5

# Pré-processamento (tipos e error_handler)
PP_BOOL_TO_DEC = 6
PP_JSONPATH = 12
PP_IN_RANGE = 13
PP_DISCARD_UNCHANGED = 19
ERR_DEFAULT = 0
ERR_DISCARD = 1

def macro_env(nome: str) -> str:
    """Variável de ambiente que ajusta uma macro: {$TEMP.CRITICO} → ZBX_TEMP_CRITICO."""
    return "ZBX_" + nome.strip("{$}").replace(".", "_")


def _macro(nome: str, padrao: str) -> Tuple[str, str]:
    return nome, os.getenv(macro_env(nome), padrao).strip() or padrao


# Limiares e janelas. Este script é o dono deles: ajuste pelo .env (ex.:
# ZBX_TEMP_CRITICO=30), nunca pela interface ou pela API, senão a próxima
# execução desfaz a mudança. Padrões de temperatura e umidade = limiares do firmware.
MACROS: List[Tuple[str, str]] = [
    _macro("{$TEMP.ALERTA}", "28"),
    _macro("{$TEMP.CRITICO}", "32"),
    _macro("{$UMID.ALERTA}", "65"),
    _macro("{$UMID.CRITICO}", "80"),
    _macro("{$PORTA.TEMPO}", "1m"),
    # Heartbeat a cada 30 s: 2 min = 4 batidas perdidas.
    _macro("{$ESP32.SEM_DADOS}", "2m"),
    _macro("{$PONTE.TEMPO}", "1m"),
]


# ============================================================
# CONTRATO (ADR-009, D2)
# ============================================================
@dataclass(frozen=True)
class Item:
    nome: str
    chave: str
    topico: str  # fonte (item mestre): ambiente, status, heartbeat, status/lwt ou ponte
    jsonpath: Optional[str]  # None = o payload já é o valor
    value_type: int
    unidades: str = ""
    boolean: bool = False
    faixa: Optional[Tuple[float, float]] = None  # fora da faixa → descarta (ex.: -999 do DHT22)
    descartar_repetidos: bool = False
    opcional: bool = False  # campo ausente/nulo → descarta em vez de ficar "não suportado"

    def preprocessing(self) -> List[Dict[str, Any]]:
        handler = ERR_DISCARD if self.opcional else ERR_DEFAULT
        passos = [_pp(PP_JSONPATH, self.jsonpath, handler)] if self.jsonpath else []
        if self.boolean:
            passos.append(_pp(PP_BOOL_TO_DEC))
        if self.faixa is not None:
            minimo, maximo = self.faixa
            passos.append(_pp(PP_IN_RANGE, f"{minimo:g}\n{maximo:g}", ERR_DISCARD))
        if self.descartar_repetidos:
            passos.append(_pp(PP_DISCARD_UNCHANGED))
        return passos


def _pp(tipo: int, params: str = "", handler: int = ERR_DEFAULT) -> Dict[str, Any]:
    return {"type": tipo, "params": params, "error_handler": handler, "error_handler_params": ""}


# Tópicos do firmware (sufixos de MQTT_TOPIC_BASE).
TOPICOS: Tuple[str, ...] = ("ambiente", "status", "heartbeat", "status/lwt")
# Estado da ponte broker público → local (1/0, retido), publicado pelo Mosquitto
# (notifications em mosquitto/config/conf.d/ponte-emqx.conf).
PONTE_TOPICO = os.getenv("MQTT_PONTE_ESTADO", "$SYS/broker/connection/cpd-ponte-emqx/state")
# Disponibilidade das checagens ativas do agent 2 no host (0 desconhecida, 1 ok, 2 indisponível).
AGENTE_KEY = "zabbix[host,active_agent,available]"


def fontes(base: str = MQTT_TOPIC_BASE) -> Dict[str, str]:
    """Fonte → tópico completo assinado por um item mestre mqtt.get."""
    return {**{t: f"{base}/{t}" for t in TOPICOS}, "ponte": PONTE_TOPICO}


def master_key(fonte: str, base: str = MQTT_TOPIC_BASE, sessao: str = MQTT_SESSION) -> str:
    return f'mqtt.get[{sessao},"{fontes(base)[fonte]}"]'


ITENS: Tuple[Item, ...] = (
    # /ambiente — a cada 30 s (fonte do clima)
    Item("Temperatura", "esp32.temp", "ambiente", "$.temp_c", VT_FLOAT, "°C", faixa=(-40, 80)),
    Item("Umidade", "esp32.umid", "ambiente", "$.umid_pct", VT_FLOAT, "%", faixa=(0, 100)),
    Item("Estado do ambiente", "esp32.ambiente", "ambiente", "$.estado", VT_TEXT),
    Item("Sensor DHT22 OK", "esp32.sensor_dht_ok", "ambiente", "$.sensor_dht_ok", VT_UNSIGNED, boolean=True),
    # /status — por evento
    Item("Porta do rack aberta", "esp32.porta", "status", "$.porta", VT_UNSIGNED, boolean=True,
         descartar_repetidos=True),
    Item("Estado geral", "esp32.estado", "status", "$.estado", VT_TEXT),
    Item("Modo de operação", "esp32.modo", "status", "$.modo", VT_TEXT),
    Item("Invasões (acumulado)", "esp32.invasoes", "status", "$.invasoes", VT_UNSIGNED),
    Item("Presença ativa", "esp32.ativo", "status", "$.ativo", VT_UNSIGNED, boolean=True),
    Item("Luz da sala acesa", "esp32.luz", "status", "$.luz", VT_UNSIGNED, boolean=True),
    Item("Distância no rack", "esp32.distancia", "status", "$.dist_cm", VT_FLOAT, "cm",
         faixa=(0, 1000), opcional=True),
    # /heartbeat — liveness (não retido)
    Item("Uptime", "esp32.heartbeat", "heartbeat", "$.uptime_s", VT_UNSIGNED, "s"),
    # /status/lwt — online/offline
    Item("Conexão MQTT (LWT)", "esp32.lwt", "status/lwt", "$.status", VT_TEXT),
    # Infraestrutura do caminho do dado
    Item("Ponte com o broker público conectada", "cpd.ponte_emqx", "ponte", None, VT_UNSIGNED),
)


@dataclass(frozen=True)
class Trigger:
    slug: str
    descricao: str  # sem o prefixo do host
    expressao: str  # use {H} para /<host>
    prioridade: int
    servico: str
    depende_de: Tuple[str, ...] = field(default_factory=tuple)


TRIGGERS: Tuple[Trigger, ...] = (
    # Caminho do dado (causa raiz): se o coletor ou a ponte caem, o dispositivo
    # parece mudo; estas triggers dizem onde está o problema e suprimem o resto.
    Trigger("agente", "Coletor MQTT (Zabbix agent 2) indisponível",
            f"last({{H}}/{AGENTE_KEY})=2", SEV_HIGH, "conectividade"),
    # O estado só é publicado quando muda: nodata() mede há quanto tempo está caída.
    # A janela ignora quedas curtas (ex.: reinício do broker) e ainda vence os 2 min
    # do heartbeat, então a causa raiz aparece antes do sintoma.
    Trigger("ponte", "Ponte com o broker público desconectada há mais de {$PONTE.TEMPO}",
            "last({H}/cpd.ponte_emqx)=0 and nodata({H}/cpd.ponte_emqx,{$PONTE.TEMPO})=1",
            SEV_AVERAGE, "conectividade", ("agente",)),
    # Liveness do dispositivo: as demais dependem destas para não alarmar em cascata.
    Trigger("lwt_offline", "Dispositivo desconectado do broker (LWT offline)",
            'find({H}/esp32.lwt,,"like","offline")=1', SEV_AVERAGE, "conectividade",
            ("agente", "ponte")),
    Trigger("sem_heartbeat", "Sem heartbeat há {$ESP32.SEM_DADOS}",
            "nodata({H}/esp32.heartbeat,{$ESP32.SEM_DADOS})=1", SEV_AVERAGE, "conectividade",
            ("agente", "ponte", "lwt_offline")),
    # Heartbeat vivo mas /ambiente parado: sem isto o clima ficaria preso no último valor.
    Trigger("sem_ambiente", "Sem leituras do /ambiente há {$ESP32.SEM_DADOS}",
            f"nodata({{H}}/{master_key('ambiente')},{{$ESP32.SEM_DADOS}})=1", SEV_AVERAGE,
            "climatizacao", ("lwt_offline", "sem_heartbeat")),
    # Segurança física
    Trigger("invasao", "Invasão ou emergência no rack",
            'find({H}/esp32.estado,,"regexp","^(INVASAO SALA|EMERGENCIA RACK)$")=1',
            SEV_HIGH, "seguranca-fisica", ("lwt_offline", "sem_heartbeat")),
    # esp32.porta descarta repetidos, então nodata() mede há quanto tempo ela não muda.
    Trigger("porta", "Porta do rack aberta há mais de {$PORTA.TEMPO}",
            "last({H}/esp32.porta)=1 and nodata({H}/esp32.porta,{$PORTA.TEMPO})=1",
            SEV_AVERAGE, "seguranca-fisica", ("lwt_offline", "sem_heartbeat")),
    # Clima (itens do tópico /ambiente, frescos a cada 30 s)
    Trigger("temp_crit", "Temperatura crítica acima de {$TEMP.CRITICO}°C",
            "min({H}/esp32.temp,1m)>{$TEMP.CRITICO}", SEV_HIGH, "climatizacao",
            ("lwt_offline", "sem_heartbeat")),
    Trigger("temp_alerta", "Temperatura em alerta acima de {$TEMP.ALERTA}°C",
            "min({H}/esp32.temp,1m)>{$TEMP.ALERTA}", SEV_WARNING, "climatizacao",
            ("lwt_offline", "sem_heartbeat", "temp_crit")),
    Trigger("umid_crit", "Umidade crítica acima de {$UMID.CRITICO}%",
            "min({H}/esp32.umid,1m)>{$UMID.CRITICO}", SEV_HIGH, "climatizacao",
            ("lwt_offline", "sem_heartbeat")),
    Trigger("umid_alerta", "Umidade em alerta acima de {$UMID.ALERTA}%",
            "min({H}/esp32.umid,1m)>{$UMID.ALERTA}", SEV_WARNING, "climatizacao",
            ("lwt_offline", "sem_heartbeat", "umid_crit")),
    Trigger("sensor_dht", "Sensor DHT22 sem leitura válida",
            "last({H}/esp32.sensor_dht_ok)=0", SEV_WARNING, "climatizacao",
            ("lwt_offline", "sem_heartbeat")),
)


def trigger_description(host: str, trig: Trigger) -> str:
    return f"[{host}] {trig.descricao}"


def trigger_expression(host: str, trig: Trigger) -> str:
    return trig.expressao.replace("{H}", f"/{host}")


# ============================================================
# CLIENTE JSON-RPC DO ZABBIX
# ============================================================
class ZabbixAPI:
    def __init__(self, url: str, user: str, password: str, timeout: int = 15):
        self.url = url
        self.user = user
        self.password = password
        self.timeout = timeout
        self.auth: Optional[str] = None
        self.req_id = 0

    def call(self, method: str, params: Optional[Any] = None) -> Any:
        self.req_id += 1
        payload: Dict[str, Any] = {
            "jsonrpc": "2.0",
            "method": method,
            "params": params if params is not None else {},
            "id": self.req_id,
        }
        headers = {"Authorization": f"Bearer {self.auth}"} if self.auth else {}
        resp = requests.post(self.url, json=payload, headers=headers, timeout=self.timeout)
        resp.raise_for_status()
        data = resp.json()

        if "error" in data:
            err = data["error"]
            raise RuntimeError(
                f"Zabbix API {method} falhou [{err.get('code')}]: "
                f"{err.get('message')} — {err.get('data', '')}"
            )
        return data.get("result")

    def login(self) -> str:
        self.auth = self.call("user.login", {"username": self.user, "password": self.password})
        return self.auth

    def logout(self) -> None:
        if self.auth:
            try:
                self.call("user.logout", {})
            except Exception:
                pass
            self.auth = None


# ============================================================
# UPSERT IDEMPOTENTE
# ============================================================
def upsert_group(api: ZabbixAPI, name: str) -> str:
    existing = api.call("hostgroup.get", {"filter": {"name": [name]}, "output": ["groupid", "name"]})
    if existing:
        gid = existing[0]["groupid"]
        print(f"  [=] Grupo '{name}' já existe (ID {gid})")
        return gid
    gid = api.call("hostgroup.create", {"name": name})["groupids"][0]
    print(f"  [+] Grupo '{name}' criado (ID {gid})")
    return gid


def upsert_host(api: ZabbixAPI, host: str, visible: str, group_id: str) -> str:
    existing = api.call("host.get", {"filter": {"host": [host]}, "output": ["hostid", "host", "name"]})
    if existing:
        hid = existing[0]["hostid"]
        api.call("host.update", {"hostid": hid, "name": visible, "groups": [{"groupid": group_id}]})
        print(f"  [=] Host '{host}' atualizado (ID {hid})")
        return hid
    hid = api.call("host.create", {
        "host": host,
        "name": visible,
        "groups": [{"groupid": group_id}],
        "interfaces": [],  # itens ativos do agent 2 não precisam de interface
        "inventory_mode": -1,
    })["hostids"][0]
    print(f"  [+] Host '{host}' criado (ID {hid})")
    return hid


def delete_obsolete_hosts(api: ZabbixAPI, hosts: Sequence[str]) -> List[str]:
    if not hosts:
        return []
    found = api.call("host.get", {"filter": {"host": list(hosts)}, "output": ["hostid", "host"]})
    if not found:
        return []
    api.call("host.delete", [h["hostid"] for h in found])
    removed = [h["host"] for h in found]
    print(f"  [-] Hosts obsoletos removidos: {', '.join(removed)}")
    return removed


def ajustar_host_servidor(api: ZabbixAPI, host: str = SERVER_HOST,
                          templates: Sequence[str] = SERVER_TEMPLATES_SEM_AGENTE) -> List[str]:
    """Tira do host do próprio Zabbix o que depende de um agent que não existe.

    Desvincula e limpa os templates (itens e triggers vão junto) e remove as
    interfaces de agent que ficaram sem uso. Idempotente; host ausente é ignorado.
    """
    found = api.call("host.get", {
        "filter": {"host": [host]},
        "output": ["hostid"],
        "selectParentTemplates": ["templateid", "name"],
        "selectInterfaces": ["interfaceid", "type"],
    })
    if not found:
        print(f"  [=] Host '{host}' não existe; nada a ajustar")
        return []
    hid = found[0]["hostid"]
    remover = [t for t in found[0]["parentTemplates"] if t["name"] in templates]
    if remover:
        api.call("host.update", {
            "hostid": hid,
            "templates_clear": [{"templateid": t["templateid"]} for t in remover],
        })
        print(f"  [-] '{host}': templates sem agent removidos: {', '.join(t['name'] for t in remover)}")

    interfaces_agent = {i["interfaceid"] for i in found[0]["interfaces"] if str(i["type"]) == "1"}
    if interfaces_agent:
        em_uso = {i["interfaceid"] for i in api.call("item.get", {"hostids": hid, "output": ["interfaceid"]})}
        livres = sorted(interfaces_agent - em_uso)
        if livres:
            api.call("hostinterface.delete", livres)
            print(f"  [-] '{host}': interface de agent sem uso removida")
    if not remover and not interfaces_agent:
        print(f"  [=] '{host}' já só com a saúde interna")
    return [t["name"] for t in remover]


def _upsert_item(api: ZabbixAPI, host_id: str, key: str, payload: Dict[str, Any],
                 create_only: Dict[str, Any]) -> str:
    existing = api.call("item.get", {"hostids": host_id, "filter": {"key_": [key]},
                                     "output": ["itemid", "key_", "type", "master_itemid"]})
    if existing and _immutable_differs(existing[0], create_only):
        # type e master_itemid não mudam por item.update: recria o item.
        api.call("item.delete", [existing[0]["itemid"]])
        print(f"  [~] Item {key} recriado (tipo ou item mestre mudou)")
        existing = []
    if existing:
        itemid = existing[0]["itemid"]
        api.call("item.update", {"itemid": itemid, **payload})
        print(f"  [=] Item '{payload['name']}' ({key}) atualizado")
        return itemid
    itemid = api.call("item.create", {"hostid": host_id, "key_": key, **create_only, **payload})["itemids"][0]
    print(f"  [+] Item '{payload['name']}' ({key}) criado")
    return itemid


def _immutable_differs(current: Dict[str, Any], wanted: Dict[str, Any]) -> bool:
    for campo in ("type", "master_itemid"):
        if campo in wanted and campo in current and str(current[campo]) != str(wanted[campo]):
            return True
    return False


def upsert_master_item(api: ZabbixAPI, host_id: str, fonte: str) -> str:
    """Item mestre mqtt.get (agent ativo): registra cada mensagem do tópico.

    Descarta mensagem idêntica à anterior: ao reconectar (agent ou ponte), o
    broker reentrega as retidas, que seriam gravadas como leitura nova e
    esconderiam um dispositivo morto. Mensagens reais do firmware nunca se
    repetem (trazem ``ts``); o estado da ponte só é publicado quando muda.
    """
    payload = {
        "name": f"MQTT {fonte} (bruto)",
        "delay": "0",  # mqtt.get é assinatura: a API 7.0 exige intervalo 0
        "history": "7d",
        "trends": "0",
        "tags": [{"tag": "fonte", "value": "mqtt"}],
        "preprocessing": [_pp(PP_DISCARD_UNCHANGED)],
    }
    return _upsert_item(api, host_id, master_key(fonte), payload,
                        {"type": ITEM_AGENT_ACTIVE, "value_type": VT_TEXT})


def upsert_dependent_item(api: ZabbixAPI, host_id: str, master_id: str, item: Item) -> str:
    payload: Dict[str, Any] = {
        "name": item.nome,
        "value_type": item.value_type,
        "units": item.unidades,
        "history": "31d",
        "trends": "365d" if item.value_type in (VT_FLOAT, VT_UNSIGNED) and not item.boolean else "0",
        "tags": [{"tag": "topico", "value": item.topico}],
    }
    if item.preprocessing():
        payload["preprocessing"] = item.preprocessing()
    return _upsert_item(api, host_id, item.chave, payload,
                        {"type": ITEM_DEPENDENT, "master_itemid": master_id, "delay": "0"})


def upsert_agent_availability_item(api: ZabbixAPI, host_id: str) -> str:
    """Item interno: o servidor sabe se as checagens ativas do agent chegam."""
    payload = {"name": "Coletor MQTT (agent 2) disponível", "delay": "1m", "history": "31d",
               "trends": "0", "tags": [{"tag": "fonte", "value": "zabbix"}]}
    return _upsert_item(api, host_id, AGENTE_KEY, payload,
                        {"type": ITEM_INTERNAL, "value_type": VT_UNSIGNED})


def prune_items(api: ZabbixAPI, host_id: str, keep_keys: Iterable[str]) -> List[str]:
    """Remove itens do host fora do contrato (ex.: o external check antigo)."""
    keep = set(keep_keys)
    current = api.call("item.get", {"hostids": host_id, "output": ["itemid", "key_"]})
    stale = [it for it in current if it["key_"] not in keep]
    if stale:
        api.call("item.delete", [it["itemid"] for it in stale])
        print(f"  [-] {len(stale)} item(ns) fora do contrato removido(s): "
              f"{', '.join(it['key_'] for it in stale)}")
    return [it["key_"] for it in stale]


def upsert_macros(api: ZabbixAPI, host_id: str, macros: List[Tuple[str, str]]) -> None:
    existing = api.call("usermacro.get", {"hostids": host_id, "output": "extend"})
    by_name = {m["macro"]: m for m in existing}
    to_create = []
    updated = 0
    for name, value in macros:
        if name not in by_name:
            to_create.append({"hostid": host_id, "macro": name, "value": value, "type": 0})
        elif str(by_name[name].get("value")) != str(value):
            api.call("usermacro.update", {"hostmacroid": by_name[name]["hostmacroid"], "value": value})
            updated += 1
    if to_create:
        api.call("usermacro.create", to_create)
        print(f"  [+] {len(to_create)} macro(s) criada(s)")
    if updated:
        print(f"  [=] {updated} macro(s) atualizada(s)")
    if not to_create and not updated:
        print("  [=] Macros já atualizadas")


def upsert_triggers(api: ZabbixAPI, host_id: str, host_name: str,
                    triggers: Sequence[Trigger] = TRIGGERS) -> Dict[str, str]:
    """Cria/atualiza as triggers do contrato (na ordem: dependências primeiro)
    e remove as que não pertencem mais a ele. Devolve slug → triggerid."""
    existing = api.call("trigger.get", {"hostids": host_id, "output": ["triggerid", "description"],
                                        "inherited": False})
    by_desc = {t["description"]: t["triggerid"] for t in existing}
    ids: Dict[str, str] = {}

    for trig in triggers:
        missing = [d for d in trig.depende_de if d not in ids]
        if missing:
            raise ValueError(f"Trigger '{trig.slug}' depende de {missing}, definidas depois dela")
        desc = trigger_description(host_name, trig)
        payload: Dict[str, Any] = {
            "description": desc,
            "expression": trigger_expression(host_name, trig),
            "priority": trig.prioridade,
            "tags": [{"tag": "servico", "value": trig.servico}],
            "dependencies": [{"triggerid": ids[d]} for d in trig.depende_de],
        }
        if desc in by_desc:
            tid = by_desc.pop(desc)
            api.call("trigger.update", {"triggerid": tid, **payload})
            print(f"  [=] Trigger '{desc}' atualizada (ID {tid})")
        else:
            tid = api.call("trigger.create", payload)["triggerids"][0]
            print(f"  [+] Trigger '{desc}' criada (ID {tid})")
        ids[trig.slug] = tid

    if by_desc:
        api.call("trigger.delete", list(by_desc.values()))
        print(f"  [-] {len(by_desc)} trigger(s) fora do contrato removida(s): {', '.join(by_desc)}")
    return ids


def _upsert_service(api: ZabbixAPI, name: str, parents: Optional[List[Dict[str, str]]] = None,
                    tags: Optional[List[Dict[str, str]]] = None,
                    problem_tags: Optional[List[Dict[str, Any]]] = None, sortorder: int = 0) -> str:
    """Cria ou atualiza um nó na árvore de Services do Zabbix 7.0."""
    existing = api.call("service.get", {"filter": {"name": name}, "output": ["serviceid", "name"]})
    payload: Dict[str, Any] = {
        "name": name,
        "algorithm": 1,
        "sortorder": sortorder,
        "parents": parents or [],
        "tags": tags or [],
        "problem_tags": problem_tags or [],
    }
    if existing:
        sid = existing[0]["serviceid"]
        api.call("service.update", {"serviceid": sid, **payload})
        print(f"  [=] Service '{name}' atualizado (ID {sid})")
        return sid
    sid = api.call("service.create", payload)["serviceids"][0]
    print(f"  [+] Service '{name}' criado (ID {sid})")
    return sid


def upsert_services_and_sla(api: ZabbixAPI) -> None:
    """Árvore de Services do CPD e SLA mensal (99.9%) ligado ao serviço raiz."""
    print("\n--- Árvore de Services e SLA ---")
    root_id = _upsert_service(api, name="CPD - Infraestrutura Crítica",
                              tags=[{"tag": "cpd", "value": "core"}], sortorder=1)
    for cname, tag_val, order in [
        ("Climatização e Ambiente", "climatizacao", 1),
        ("Segurança Física e Acesso", "seguranca-fisica", 2),
        ("Conectividade e Telemetria MQTT", "conectividade", 3),
    ]:
        _upsert_service(api, name=cname, parents=[{"serviceid": root_id}],
                        problem_tags=[{"tag": "servico", "operator": 0, "value": tag_val}],
                        sortorder=order)

    sla_name = "CPD - Disponibilidade Mensal 99.9%"
    existing = api.call("sla.get", {"filter": {"name": sla_name}, "output": ["slaid", "name"]})
    sla_payload: Dict[str, Any] = {
        "name": sla_name,
        "slo": 99.9,
        "period": 1,
        "timezone": "America/Sao_Paulo",
        "effective_date": 1704067200,
        "status": 1,
        "service_tags": [{"tag": "cpd", "operator": 0, "value": "core"}],
    }
    if existing:
        slaid = existing[0]["slaid"]
        api.call("sla.update", {"slaid": slaid, **sla_payload})
        print(f"  [=] SLA '{sla_name}' atualizado (ID {slaid})")
    else:
        slaid = api.call("sla.create", sla_payload)["slaids"][0]
        print(f"  [+] SLA '{sla_name}' criado (ID {slaid})")


def export_host(api: ZabbixAPI, host_id: str, path: str) -> None:
    """Exporta o host para YAML (só referência: a fonte da verdade é este script)."""
    try:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        yaml_content = api.call("configuration.export", {"format": "yaml", "options": {"hosts": [host_id]}})
        with open(path, "w", encoding="utf-8", newline="\n") as f:
            f.write(yaml_content)
        print(f"  [+] Exportado para {path}")
    except Exception as exc:
        print(f"  [!] Aviso: não foi possível exportar '{path}': {exc}")


def provision_rack(api: ZabbixAPI, group_id: str, host: str = RACK_HOST,
                   visible: str = RACK_VISIBLE) -> Dict[str, str]:
    host_id = upsert_host(api, host, visible, group_id)
    masters = {f: upsert_master_item(api, host_id, f) for f in fontes()}
    for item in ITENS:
        upsert_dependent_item(api, host_id, masters[item.topico], item)
    upsert_agent_availability_item(api, host_id)
    prune_items(api, host_id, [master_key(f) for f in fontes()] + [i.chave for i in ITENS] + [AGENTE_KEY])
    upsert_macros(api, host_id, MACROS)
    ids = upsert_triggers(api, host_id, host)
    export_host(api, host_id, EXPORT_FILE)
    return ids


# ============================================================
# EXECUÇÃO PRINCIPAL
# ============================================================
def main() -> None:
    print("=" * 64)
    print("  PROVISIONAMENTO DO ZABBIX 7.0 (contrato do firmware, ADR-009)")
    print("=" * 64)
    print(f"Servidor : {ZABBIX_URL}")
    print(f"Host     : {RACK_HOST} (grupo {HOST_GROUP})")
    print(f"Tópicos  : {MQTT_TOPIC_BASE}/{{{','.join(TOPICOS)}}} via sessão '{MQTT_SESSION}'")
    print()

    api = ZabbixAPI(API_URL, ZABBIX_USER, ZABBIX_PASSWORD)
    try:
        print("[1/4] Autenticando na API JSON-RPC...")
        api.login()
        print("  [+] Autenticação OK")

        print(f"\n[2/4] Grupo '{HOST_GROUP}', hosts obsoletos e host do próprio Zabbix...")
        group_id = upsert_group(api, HOST_GROUP)
        delete_obsolete_hosts(api, OBSOLETE_HOSTS)
        ajustar_host_servidor(api)

        print(f"\n[3/4] Host {RACK_HOST}: itens, macros e triggers...")
        provision_rack(api, group_id)

        print("\n[4/4] Services e SLA...")
        upsert_services_and_sla(api)

        print("\n✅ Provisionamento concluído")
        print(f"  Dados     : {ZABBIX_URL}/zabbix.php?action=latest.view")
        print(f"  Problemas : {ZABBIX_URL}/zabbix.php?action=problem.view")
    except Exception as exc:
        print(f"\n❌ ERRO FATAL: {exc}")
        sys.exit(1)
    finally:
        api.logout()


if __name__ == "__main__":
    main()
