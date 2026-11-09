"""全新进程启动，避免 conftest 的预先导入掩盖地图客户端循环引用。"""
import subprocess
import sys

import pytest


@pytest.mark.parametrize('first_import', [
    'from app.main import create_app',
    'from app.services.amap.client import AmapClient',
    'from app.services.map import MapProviderRegistry',
    'from app.services.planner.runtime import PlanningRun',
    'from app.services.llm.service import LLMService',
    'from app.services.planner import PlanResult, PlanValidator, PlanningConstraints, ScheduledDay, build_days, normalize_request, plan_trip, summarise_issues; from app.services.llm import LLMService, UsageTracker, validate_selection_against_candidates',
])
def test_fresh_process_import_and_openapi(first_import: str) -> None:
    source = first_import + '''
from app.main import create_app
schema = create_app().openapi()
path = schema['paths']['/api/trips/{trip_id}/preflight']
assert {'get', 'put'} <= path.keys()
assert schema['components']['schemas']['SavePreflightRequest']['properties']['checked']['type'] == 'boolean'
'''
    result = subprocess.run([sys.executable, '-c', source], capture_output=True, text=True, timeout=20)
    assert result.returncode == 0, result.stderr
