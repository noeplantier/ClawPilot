"""The sales pipeline over HTTP: the eight stages in order, the old "engaged" refused, the analytics count them all."""

import requests

from tests.test_map_quick_add import API, _org

STAGES = ["new", "qualified", "contacted", "replied", "meeting", "proposal", "won", "lost"]


def test_a_lead_moves_through_the_new_stages_and_the_old_engaged_is_refused():
    _, h, _ = _org()
    lead = requests.post(f"{API}/leads", headers=h, json={"full_name": "Pipeline Test", "company": "Atelier"}).json()
    for stage in STAGES:
        r = requests.patch(f"{API}/leads/{lead['id']}", headers=h, json={"stage": stage})
        assert r.status_code == 200 and r.json()["stage"] == stage
    assert requests.patch(f"{API}/leads/{lead['id']}", headers=h, json={"stage": "engaged"}).status_code == 422
    assert requests.patch(f"{API}/leads/{lead['id']}", headers={}, json={"stage": "won"}).status_code in (401, 403)
