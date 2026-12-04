"""
conftest.py — Configuração do pytest e fixtures compartilhadas.
"""

import os
import sys

import pytest

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)


@pytest.fixture
def zabbix_mock(mocker):
    mock = mocker.patch("configurar_zabbix.ZabbixAPI")
    instance = mock.return_value
    instance.call = mocker.MagicMock()
    instance.login = mocker.MagicMock()
    instance.logout = mocker.MagicMock()
    return instance
