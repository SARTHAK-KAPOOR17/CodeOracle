from fastapi.testclient import TestClient

from app.main import create_app


def test_metrics_endpoint_exposes_pipeline_and_http_metrics() -> None:
    client = TestClient(create_app())
    assert client.get("/health").status_code == 200
    body = client.get("/metrics").text
    for name in (
        "faultline_stage_duration_seconds",
        "faultline_llm_requests_total",
        "faultline_llm_errors_total",
        "faultline_fixes_generated_total",
        "faultline_analyzer_http_request",
    ):
        assert name in body, name
