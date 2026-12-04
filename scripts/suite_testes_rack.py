#!/usr/bin/env python3
"""
Suíte E2E do rack (ADR-009, D5): firmware → broker local (mTLS) → agent 2 → Zabbix.

Publica PAYLOADS REAIS do firmware (tests/fixtures/firmware) nos tópicos reais
do broker local (<MQTT_TOPIC_BASE>/{status,ambiente,heartbeat,status/lwt}) e
confere, para cada cenário, os itens e a transição PROBLEM → OK das triggers.
As triggers são localizadas PELO NOME, a partir da mesma definição usada no
provisionamento (configurar_zabbix.TRIGGERS): não há ID fixo.

Enquanto roda, uma thread imita o firmware publicando /ambiente e /heartbeat
a cada E2E_INTERVALO_SEC. As mensagens retidas existentes antes da suíte são
restauradas no final.

ATENÇÃO: injeta dados no host real (esp32-rack-01). Use em ambiente de teste.

Variáveis: ZABBIX_URL, ZABBIX_USER, ZABBIX_PASSWORD, ZABBIX_HOST, MQTT_CONTAINER,
MQTT_PORT, MQTT_CA_FILE, MQTT_CERT_FILE, MQTT_KEY_FILE, MQTT_TOPIC_BASE,
E2E_CENARIOS (ex.: "invasao,porta"; padrão: todos), E2E_INTERVALO_SEC,
E2E_REPORT_DIR.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import configurar_zabbix as cz  # noqa: E402 — fonte única de itens e triggers

FIXTURES = ROOT / "tests" / "fixtures" / "firmware"

ZABBIX_URL = cz._normalize_zabbix_url(os.getenv("ZABBIX_URL", "http://localhost:8080"))
ZABBIX_USER = os.getenv("ZABBIX_USER", "Admin")
ZABBIX_PASSWORD = os.getenv("ZABBIX_PASSWORD") or os.getenv("ZABBIX_PASS", "zabbix")
HOST_NAME = os.getenv("ZABBIX_HOST", cz.RACK_HOST)

MQTT_HOST = os.getenv("MQTT_CONTAINER", "cpd-mosquitto")
MQTT_PORT = int(os.getenv("MQTT_PORT", "8883"))
MQTT_CA_FILE = os.getenv("MQTT_CA_FILE", "/app/certs/ca.crt")
MQTT_CERT_FILE = os.getenv("MQTT_CERT_FILE", "/app/certs/client.crt")
MQTT_KEY_FILE = os.getenv("MQTT_KEY_FILE", "/app/certs/client.key")
TOPIC_BASE = os.getenv("MQTT_TOPIC_BASE", cz.MQTT_TOPIC_BASE).rstrip("/")
RETIDOS = ("status/lwt", "status", "ambiente")

INTERVALO_SEC = float(os.getenv("E2E_INTERVALO_SEC", "15"))
POLL_INTERVAL_SEC = 3
REPORT_DIR = Path(os.getenv("E2E_REPORT_DIR", "reports"))


# ============================================================
# MQTT
# ============================================================
def fixture(nome: str, **alteracoes: Any) -> Dict[str, Any]:
    """Payload real do firmware com ``ts`` do momento, como o ESP32 envia.

    O ``ts`` novo importa: o Zabbix descarta mensagem idêntica à anterior
    (reentrega de retida), então um payload repetido não seria registrado.
    """
    payload = json.loads((FIXTURES / f"{nome}.json").read_text(encoding="utf-8"))
    if "ts" in payload:
        payload["ts"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S.%f")
        payload["time_source"] = "NTP"
    payload.update(alteracoes)
    return payload


def _tls_args() -> List[str]:
    return ["-h", MQTT_HOST, "-p", str(MQTT_PORT),
            "--cafile", MQTT_CA_FILE, "--cert", MQTT_CERT_FILE, "--key", MQTT_KEY_FILE]


def publish_mqtt(topico: str, payload: Any, retain: bool = False) -> None:
    corpo = payload if isinstance(payload, str) else json.dumps(payload, separators=(",", ":"))
    cmd = ["mosquitto_pub", *_tls_args(), "-t", f"{TOPIC_BASE}/{topico}", "-s"]
    if retain:
        cmd.append("-r")
    subprocess.run(cmd, input=corpo, check=True, capture_output=True, text=True, timeout=15)


def snapshot_retidos() -> Dict[str, Optional[str]]:
    """Mensagem retida atual de cada tópico retido (None se não houver)."""
    snap: Dict[str, Optional[str]] = {}
    for topico in RETIDOS:
        r = subprocess.run(
            ["mosquitto_sub", *_tls_args(), "-t", f"{TOPIC_BASE}/{topico}",
             "--retained-only", "-C", "1", "-W", "2"],
            capture_output=True, text=True, timeout=15,
        )
        texto = r.stdout.strip()
        snap[topico] = texto if r.returncode == 0 and texto else None
    return snap


def restaurar_retidos(snap: Dict[str, Optional[str]]) -> None:
    for topico, corpo in snap.items():
        if corpo is not None:
            publish_mqtt(topico, corpo, retain=True)


class SimuladorFirmware(threading.Thread):
    """Publica /heartbeat e /ambiente periodicamente, como o firmware (a cada 30 s)."""

    def __init__(self, intervalo: float = INTERVALO_SEC, publicar: Callable = None):
        super().__init__(daemon=True)
        self.intervalo = intervalo
        self.publicar = publicar or (lambda *a, **k: publish_mqtt(*a, **k))
        self.ambiente = "ambiente__normal"
        self.ambiente_alt: Dict[str, Any] = {}
        self.ambiente_ativo = threading.Event()
        self.ambiente_ativo.set()
        self.ativo = threading.Event()
        self.ativo.set()
        self._parar = threading.Event()
        self.uptime = 0
        self.erro: Optional[Exception] = None

    def definir_ambiente(self, nome: str, **alt: Any) -> None:
        self.ambiente, self.ambiente_alt = nome, alt
        if self.ativo.is_set() and self.ambiente_ativo.is_set():
            self.publicar("ambiente", fixture(nome, **alt), retain=True)

    def run(self) -> None:
        while not self._parar.is_set():
            if self.ativo.is_set():
                try:
                    self.uptime += int(self.intervalo)
                    self.publicar("heartbeat", fixture("heartbeat__rtc", uptime_s=self.uptime))
                    if self.ambiente_ativo.is_set():
                        self.publicar("ambiente", fixture(self.ambiente, **self.ambiente_alt), retain=True)
                except Exception as exc:  # registrado e reportado pelo cenário
                    self.erro = exc
            self._parar.wait(self.intervalo)

    def parar(self) -> None:
        self._parar.set()


# ============================================================
# ZABBIX
# ============================================================
ZabbixClient = cz.ZabbixAPI


def aguardar(condicao: Callable[[], Any], descricao: str, timeout: float) -> Any:
    limite = time.monotonic() + timeout
    ultimo = None
    while time.monotonic() < limite:
        ok, ultimo = condicao()
        if ok:
            return ultimo
        time.sleep(POLL_INTERVAL_SEC)
    raise TimeoutError(f"Timeout ({timeout:.0f}s) aguardando {descricao} (último: {ultimo!r})")


def resolver_triggers(api, host: str = HOST_NAME) -> Dict[str, str]:
    """slug → triggerid, casando a descrição gerada pelo provisionamento."""
    por_desc = {t["description"]: t["triggerid"]
                for t in api.call("trigger.get", {"host": host, "output": ["triggerid", "description"]})}
    ids, faltando = {}, []
    for trig in cz.TRIGGERS:
        desc = cz.trigger_description(host, trig)
        if desc in por_desc:
            ids[trig.slug] = por_desc[desc]
        else:
            faltando.append(desc)
    if faltando:
        raise RuntimeError("Triggers ausentes (rode `make setup-triggers`): " + "; ".join(faltando))
    return ids


def aguardar_item(api, chave: str, predicado: Callable[[str], bool], timeout: float = 60) -> str:
    def cond():
        r = api.call("item.get", {"host": HOST_NAME, "filter": {"key_": [chave]},
                                  "output": ["lastvalue", "state", "error"]})
        if not r:
            return False, "item inexistente"
        if r[0]["state"] == "1":
            return False, f"não suportado: {r[0]['error']}"
        valor = r[0]["lastvalue"]
        try:
            return predicado(valor), valor
        except ValueError:
            return False, valor
    return aguardar(cond, f"item {chave}", timeout)


def aguardar_trigger(api, triggerid: str, valor: str, rotulo: str, timeout: float) -> None:
    estado = "PROBLEM" if valor == "1" else "OK"

    def cond():
        r = api.call("trigger.get", {"triggerids": [triggerid], "output": ["value"]})
        atual = r[0]["value"] if r else None
        return atual == valor, atual
    aguardar(cond, f"trigger '{rotulo}' → {estado}", timeout)


# ============================================================
# CENÁRIOS
# ============================================================
@dataclass
class Cenario:
    nome: str
    slugs: List[str]
    provocar: Callable[["Contexto"], None]
    normalizar: Callable[["Contexto"], None]
    itens: Dict[str, Callable[[str], bool]] = field(default_factory=dict)
    timeout: float = 120


@dataclass
class Contexto:
    api: Any
    sim: SimuladorFirmware


def _status(nome: str) -> Callable[[Contexto], None]:
    return lambda ctx: publish_mqtt("status", fixture(nome), retain=True)


def _ambiente(nome: str, **alt: Any) -> Callable[[Contexto], None]:
    return lambda ctx: ctx.sim.definir_ambiente(nome, **alt)


def _lwt(nome: str) -> Callable[[Contexto], None]:
    return lambda ctx: publish_mqtt("status/lwt", fixture(nome), retain=True)


def _silenciar(ctx: Contexto) -> None:
    ctx.sim.ativo.clear()


def _parar_ambiente(ctx: Contexto) -> None:
    ctx.sim.ambiente_ativo.clear()


def _retomar_ambiente(ctx: Contexto) -> None:
    ctx.sim.ambiente_ativo.set()
    ctx.sim.definir_ambiente("ambiente__normal")


def _retomar(ctx: Contexto) -> None:
    ctx.sim.ativo.set()
    publish_mqtt("heartbeat", fixture("heartbeat__rtc"))


CENARIOS: List[Cenario] = [
    Cenario("invasao", ["invasao"], _status("status__invasao"), _status("status__normal"),
            {"esp32.estado": lambda v: v == "INVASAO SALA"}, timeout=60),
    # nodata() é avaliado pelo timer do servidor: até {$PORTA.TEMPO} + ~30 s.
    Cenario("porta", ["porta"], _status("status__porta_aberta_boot"), _status("status__normal"),
            {"esp32.porta": lambda v: v == "1"}, timeout=150),
    # min(...,1m): precisa de 1 min de leituras altas para disparar e para normalizar.
    Cenario("clima", ["temp_crit", "umid_crit"], _ambiente("ambiente__critico", umid_pct=86.0),
            _ambiente("ambiente__normal"),
            {"esp32.temp": lambda v: float(v) > 32, "esp32.umid": lambda v: float(v) > 80}, timeout=150),
    Cenario("sensor", ["sensor_dht"], _ambiente("ambiente__sensor_perdido_boot"),
            _ambiente("ambiente__normal"), {"esp32.sensor_dht_ok": lambda v: v == "0"}, timeout=60),
    Cenario("lwt", ["lwt_offline"], _lwt("lwt__offline"), _lwt("lwt__online"),
            {"esp32.lwt": lambda v: v == "offline"}, timeout=60),
    # Heartbeat vivo, /ambiente parado: {$ESP32.SEM_DADOS} + intervalo do timer.
    Cenario("ambiente", ["sem_ambiente"], _parar_ambiente, _retomar_ambiente, timeout=210),
    # {$ESP32.SEM_DADOS} = 2m sem heartbeat + intervalo do timer.
    Cenario("heartbeat", ["sem_heartbeat"], _silenciar, _retomar, timeout=210),
]


def preparar(ctx: Contexto, ids: Dict[str, str]) -> None:
    _lwt("lwt__online")(ctx)
    _status("status__normal")(ctx)
    ctx.sim.definir_ambiente("ambiente__normal")
    aguardar_item(ctx.api, "esp32.lwt", lambda v: v == "online")
    aguardar_item(ctx.api, "esp32.estado", lambda v: v == "NORMAL")
    for slug, tid in ids.items():
        aguardar_trigger(ctx.api, tid, "0", slug, timeout=180)


def executar(ctx: Contexto, ids: Dict[str, str], cenario: Cenario, n: int, total: int) -> None:
    inicio = time.monotonic()
    cenario.provocar(ctx)
    for chave, pred in cenario.itens.items():
        aguardar_item(ctx.api, chave, pred)
    for slug in cenario.slugs:
        aguardar_trigger(ctx.api, ids[slug], "1", slug, cenario.timeout)
    t_problem = time.monotonic() - inicio
    cenario.normalizar(ctx)
    for slug in cenario.slugs:
        aguardar_trigger(ctx.api, ids[slug], "0", slug, cenario.timeout)
    if ctx.sim.erro:
        raise RuntimeError(f"Simulador do firmware falhou: {ctx.sim.erro}")
    print(f"[{n}/{total}] {cenario.nome}: PROBLEM em {t_problem:.0f}s, OK em "
          f"{time.monotonic() - inicio - t_problem:.0f}s ({', '.join(cenario.slugs)})")


# ============================================================
# RELATÓRIO
# ============================================================
def _ordem(ev: dict) -> tuple[int, int]:
    return int(ev["clock"]), int(ev["eventid"])


def parear_eventos(tid: str, problems: list[dict], recoveries: list[dict]) -> tuple[Optional[dict], Optional[dict]]:
    """Primeiro PROBLEM da trigger e o OK que o resolveu.

    Usa o vínculo do próprio Zabbix (r_eventid do PROBLEM = eventid do OK). Sem ele,
    o primeiro OK posterior ao PROBLEM. Uma trigger pode disparar mais de uma vez na
    janela (ex.: /ambiente ao parar o simulador no fim); pegar o último PROBLEM e o
    último OK, sem parear, dava tempos de recuperação negativos.
    """
    probs = sorted((e for e in problems if str(e["objectid"]) == tid), key=_ordem)
    oks = sorted((e for e in recoveries if str(e["objectid"]) == tid), key=_ordem)
    ok_por_id = {str(e["eventid"]): e for e in oks}
    for p in probs:
        r = str(p.get("r_eventid") or "0")
        if r != "0" and r in ok_por_id:
            return p, ok_por_id[r]
        if "r_eventid" not in p:
            posterior = next((o for o in oks if _ordem(o) > _ordem(p)), None)
            if posterior:
                return p, posterior
    return (probs[0] if probs else None), None


def export_e2e_report(
    started_at_utc: datetime,
    trigger_ids: list[str],
    problems: list[dict],
    recoveries: list[dict],
    status: str,
    error_message: str | None = None,
) -> Path:
    finished_at_utc = datetime.now(timezone.utc)
    REPORT_DIR.mkdir(parents=True, exist_ok=True)

    def _iso(clock: Optional[int]) -> Optional[str]:
        return datetime.fromtimestamp(clock, tz=timezone.utc).isoformat() if clock is not None else None

    triggers_summary = []
    for tid in [str(t) for t in trigger_ids]:
        ev_p, ev_o = parear_eventos(tid, problems, recoveries)
        p_clock = int(ev_p["clock"]) if ev_p else None
        o_clock = int(ev_o["clock"]) if ev_o else None
        triggers_summary.append({
            "triggerid": tid,
            "name": (ev_p or ev_o or {}).get("name", ""),
            "problem_eventid": str(ev_p["eventid"]) if ev_p else None,
            "problem_timestamp_utc": _iso(p_clock),
            "ok_eventid": str(ev_o["eventid"]) if ev_o else None,
            "ok_timestamp_utc": _iso(o_clock),
            "recovery_seconds": o_clock - p_clock if p_clock is not None and o_clock is not None else None,
        })

    payload = {
        "schema_version": "1.0",
        "host": HOST_NAME,
        "status": status,
        "started_at_utc": started_at_utc.isoformat(),
        "finished_at_utc": finished_at_utc.isoformat(),
        "duration_seconds": round((finished_at_utc - started_at_utc).total_seconds(), 2),
        "error": error_message,
        "summary": {
            "total_triggers": len(triggers_summary),
            "passed": sum(1 for t in triggers_summary if t["problem_eventid"] and t["ok_eventid"]),
            "failed": sum(1 for t in triggers_summary if not (t["problem_eventid"] and t["ok_eventid"])),
        },
        "triggers": triggers_summary,
    }

    stamp = finished_at_utc.strftime("%Y%m%d_%H%M%S")
    history_file = REPORT_DIR / f"e2e_{stamp}.json"
    rendered = json.dumps(payload, indent=2, ensure_ascii=False) + "\n"
    history_file.write_text(rendered, encoding="utf-8")
    (REPORT_DIR / "e2e_latest.json").write_text(rendered, encoding="utf-8")
    return history_file


def audit_generated_events(
    rpc_client,
    trigger_ids: list[str],
    time_from: int,
    wait_timeout: float = 5.0,
    started_at_utc: datetime | None = None,
) -> Path:
    """Confere em event.get um PROBLEM e um OK por trigger e grava o relatório."""
    expected = {str(tid) for tid in trigger_ids}
    deadline = time.monotonic() + wait_timeout
    while True:
        events = rpc_client.call("event.get", {
            "output": ["eventid", "objectid", "clock", "ns", "value", "name", "r_eventid"],
            "source": 0, "object": 0, "objectids": trigger_ids, "time_from": time_from,
            "sortfield": ["clock", "eventid"], "sortorder": "ASC",
        }) or []
        problems = [ev for ev in events if str(ev.get("value")) == "1"]
        recoveries = [ev for ev in events if str(ev.get("value")) == "0"]
        pares = {tid: parear_eventos(tid, problems, recoveries) for tid in expected}
        missing_problem = sorted(t for t, (p, _) in pares.items() if p is None)
        missing_ok = sorted(t for t, (p, o) in pares.items() if p is not None and o is None)
        if (not missing_problem and not missing_ok) or time.monotonic() >= deadline:
            break
        time.sleep(0.5)

    print("\n" + "-" * 72)
    print(f"AUDITORIA DE EVENTOS (desde epoch={time_from}) | PROBLEM: {len(problems)} | OK: {len(recoveries)}")
    for label, group in (("PROBLEM", problems), ("OK", recoveries)):
        for ev in group:
            ts = datetime.fromtimestamp(int(ev["clock"])).strftime("%H:%M:%S")
            print(f"  [{label:7}] eventid={ev['eventid']} triggerid={ev['objectid']} {ts} {ev.get('name', '')}")

    ref_start = started_at_utc or datetime.fromtimestamp(time_from, tz=timezone.utc)
    if missing_problem or missing_ok:
        detalhes = []
        if missing_problem:
            detalhes.append(f"sem PROBLEM: {', '.join(missing_problem)}")
        if missing_ok:
            detalhes.append(f"sem OK: {', '.join(missing_ok)}")
        err_msg = "Auditoria de eventos Zabbix incompleta (" + " | ".join(detalhes) + ")"
        report_path = export_e2e_report(ref_start, trigger_ids, problems, recoveries, "FAIL", err_msg)
        print(f"[RELATÓRIO] {report_path}")
        raise RuntimeError(err_msg)

    report_path = export_e2e_report(ref_start, trigger_ids, problems, recoveries, "PASS")
    print(f"[RELATÓRIO] {report_path} (e {REPORT_DIR / 'e2e_latest.json'})")
    return report_path


# ============================================================
# EXECUÇÃO
# ============================================================
def selecionar_cenarios(filtro: str = os.getenv("E2E_CENARIOS", "")) -> List[Cenario]:
    nomes = [n.strip() for n in filtro.split(",") if n.strip()]
    if not nomes:
        return CENARIOS
    desconhecidos = set(nomes) - {c.nome for c in CENARIOS}
    if desconhecidos:
        raise ValueError(f"Cenários desconhecidos: {sorted(desconhecidos)}")
    return [c for c in CENARIOS if c.nome in nomes]


def main() -> int:
    started_at_utc = datetime.now(timezone.utc)
    suite_started_at = int(time.time()) - 5
    cenarios = selecionar_cenarios()
    print("=" * 72)
    print(f"SUÍTE E2E — {HOST_NAME} | {TOPIC_BASE}/* via {MQTT_HOST}:{MQTT_PORT} (mTLS)")
    print(f"Cenários: {', '.join(c.nome for c in cenarios)}")
    print("=" * 72)

    api = ZabbixClient(f"{ZABBIX_URL}/api_jsonrpc.php", ZABBIX_USER, ZABBIX_PASSWORD)
    sim: Optional[SimuladorFirmware] = None
    snap: Optional[Dict[str, Optional[str]]] = None
    alvo: List[str] = []
    report_written = False
    try:
        api.login()
        ids = resolver_triggers(api)
        alvo = [ids[s] for c in cenarios for s in c.slugs]
        print(f"[0] Triggers resolvidas pelo nome: {len(ids)} | sob teste: {len(alvo)}")
        # As triggers do caminho do dado (agente, ponte) exigem derrubar
        # containers: validadas à parte (ADR-009, etapa 2).

        snap = snapshot_retidos()
        sim = SimuladorFirmware()
        sim.start()
        ctx = Contexto(api, sim)
        preparar(ctx, ids)
        print("[0] Estado inicial: dispositivo online, tudo normal, todas as triggers OK")

        for n, cenario in enumerate(cenarios, 1):
            executar(ctx, ids, cenario, n, len(cenarios))

        audit_generated_events(api, alvo, suite_started_at, started_at_utc=started_at_utc)
        report_written = True
        print("=" * 72)
        print(f"RESULTADO: {len(cenarios)} CENÁRIO(S) APROVADO(S)")
        return 0
    except Exception as exc:
        if not report_written:
            path = export_e2e_report(started_at_utc, alvo, [], [], "FAIL", str(exc))
            print(f"[RELATÓRIO] Falha registrada em {path}", file=sys.stderr)
        print(f"\n[FALHA NA SUÍTE] {exc}", file=sys.stderr)
        return 1
    finally:
        if sim is not None:
            sim.parar()
        if snap is not None:
            try:
                restaurar_retidos(snap)
                print("[LIMPEZA] Mensagens retidas anteriores restauradas")
            except Exception as exc:
                print(f"[LIMPEZA] Falha ao restaurar retidas: {exc}", file=sys.stderr)
        api.logout()


if __name__ == "__main__":
    sys.exit(main())
