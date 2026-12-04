"""
test_contrato_firmware.py — Contrato de telemetria (ADR-009).

Cada payload em tests/fixtures/firmware/ reproduz o formato gerado pelo firmware
RackMonitor-Elo5 e DEVE ser aceito pelo schema do respectivo tópico em firmware/.
Os testes negativos garantem que o schema continua restritivo.
"""

import json
from pathlib import Path

import jsonschema
import pytest

BASE_DIR = Path(__file__).resolve().parent.parent
FIXTURES_DIR = BASE_DIR / "tests" / "fixtures" / "firmware"
SCHEMAS_DIR = BASE_DIR / "firmware"

TOPICOS = ("status", "ambiente", "heartbeat", "lwt")


def carregar_schema(topico: str) -> dict:
    return json.loads((SCHEMAS_DIR / f"{topico}-schema.json").read_text(encoding="utf-8"))


def validador(topico: str) -> jsonschema.Draft7Validator:
    return jsonschema.Draft7Validator(
        carregar_schema(topico), format_checker=jsonschema.FormatChecker()
    )


def fixtures_do_topico(topico: str) -> list[Path]:
    return sorted(FIXTURES_DIR.glob(f"{topico}__*.json"))


def carregar_fixture(nome: str) -> dict:
    return json.loads((FIXTURES_DIR / nome).read_text(encoding="utf-8"))


TODAS_FIXTURES = [
    pytest.param(topico, caminho, id=caminho.stem)
    for topico in TOPICOS
    for caminho in fixtures_do_topico(topico)
]


# ---------------------------------------------------------------- estrutura
@pytest.mark.parametrize("topico", TOPICOS)
def test_schema_e_draft7_valido(topico):
    jsonschema.Draft7Validator.check_schema(carregar_schema(topico))


@pytest.mark.parametrize("topico", TOPICOS)
def test_todo_topico_tem_fixture(topico):
    assert fixtures_do_topico(topico), f"sem fixture para o tópico {topico}"


# ---------------------------------------------------- payloads reais aceitos
@pytest.mark.parametrize(("topico", "caminho"), TODAS_FIXTURES)
def test_payload_real_do_firmware_e_aceito(topico, caminho):
    payload = json.loads(caminho.read_text(encoding="utf-8"))
    erros = [e.message for e in validador(topico).iter_errors(payload)]
    assert erros == [], f"{caminho.name} rejeitado: {erros}"


# ------------------------------------------------------- status: negativos
@pytest.fixture
def status_normal():
    return carregar_fixture("status__normal.json")


@pytest.mark.parametrize(
    ("campo", "valor"),
    [
        ("porta", "ABERTA"),  # boolean no firmware, nunca texto
        ("temp_c", "24.0"),
        ("temp_c", 150),
        ("umid_pct", 101),
        ("estado", "ESTADO_QUE_NAO_EXISTE"),
        ("modo", "AUTO"),
        ("ip", "999.999.999.999"),
        ("ts", "12/11 13:46:47"),
        ("invasoes", -1),
    ],
)
def test_status_rejeita_valor_invalido(status_normal, campo, valor):
    status_normal[campo] = valor
    assert not validador("status").is_valid(status_normal)


@pytest.mark.parametrize("campo", ["porta", "estado", "temp_c", "invasoes", "ts"])
def test_status_rejeita_campo_obrigatorio_ausente(status_normal, campo):
    del status_normal[campo]
    assert not validador("status").is_valid(status_normal)


def test_status_rejeita_campo_extra(status_normal):
    status_normal["nonce"] = 1  # o firmware não envia nonce (ADR-009)
    assert not validador("status").is_valid(status_normal)


# ----------------------------------------------- demais tópicos: negativos
def test_ambiente_rejeita_estado_do_alarme():
    payload = carregar_fixture("ambiente__normal.json")
    payload["estado"] = "NORMAL"  # estado de ambiente é OK/ALERTA/CRITICO
    assert not validador("ambiente").is_valid(payload)


def test_ambiente_exige_limiares():
    payload = carregar_fixture("ambiente__normal.json")
    del payload["limiares"]["t_crit"]
    assert not validador("ambiente").is_valid(payload)


def test_heartbeat_rejeita_uptime_negativo():
    payload = carregar_fixture("heartbeat__rtc.json")
    payload["uptime_s"] = -1
    assert not validador("heartbeat").is_valid(payload)


def test_lwt_so_aceita_online_offline():
    assert not validador("lwt").is_valid({"status": "talvez"})
