"""Fail CI if the persisted outreach pipeline E2E was skipped or omitted from the backend test run."""

from __future__ import annotations

import sys
import xml.etree.ElementTree as ET
from pathlib import Path

EXPECTED = "test_real_pipeline_through_campaign_queue_and_simulated_delivery"


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: assert_pipeline_e2e.py <junit.xml>")
    report = Path(sys.argv[1])
    if not report.is_file():
        raise SystemExit(f"backend test report not found: {report}")

    cases = [case for case in ET.parse(report).iter("testcase") if case.get("name") == EXPECTED]
    if len(cases) != 1:
        raise SystemExit(f"expected exactly one {EXPECTED} result; found {len(cases)}")
    case = cases[0]
    result = next((tag for tag in ("skipped", "failure", "error") if case.find(tag) is not None), None)
    if result:
        raise SystemExit(f"{EXPECTED} did not pass (JUnit result: {result})")
    print(f"Required persisted pipeline E2E passed: {EXPECTED}")


if __name__ == "__main__":
    main()
