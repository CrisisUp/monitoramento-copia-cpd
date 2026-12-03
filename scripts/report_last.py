#!/usr/bin/env python3
"""Exibe o último relatório E2E (reports/e2e_latest.json) formatado no terminal."""
from __future__ import annotations

import json
import sys
from pathlib import Path

REPORT = Path("reports/e2e_latest.json")


def main() -> int:
    if not REPORT.is_file():
        print(
            f"❌ Nenhum relatório encontrado em {REPORT}. Rode 'make test-rack' primeiro.",
            file=sys.stderr,
        )
        return 1

    data = json.loads(REPORT.read_text(encoding="utf-8"))
    summary = data["summary"]

    print("=" * 72)
    print(
        f"RELATÓRIO E2E — {data['host']} | STATUS: {data['status']} "
        f"({summary['passed']}/{summary['total_triggers']} triggers)"
    )
    print(f"Início UTC : {data['started_at_utc']}")
    print(f"Fim UTC    : {data['finished_at_utc']} (duração: {data['duration_seconds']}s)")
    print("-" * 72)

    for tr in data["triggers"]:
        rec = f"{tr['recovery_seconds']}s"
        print(
            f"  Trigger {tr['triggerid']:<6} | "
            f"PROBLEM={str(tr['problem_eventid']):<6} | "
            f"OK={str(tr['ok_eventid']):<6} | "
            f"rec={rec:<5} | {tr['name']}"
        )

    print("=" * 72)
    return 0


if __name__ == "__main__":
    sys.exit(main())
