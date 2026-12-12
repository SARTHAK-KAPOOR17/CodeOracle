"""GitHub installation tokens are ~380 characters today; the API must accept them."""

import pytest
from pydantic import ValidationError

from app.models import AnalyzeRequest, FixRequest, IndexRequest

TOKEN_383 = "ghs_" + "A" * 379  # length of a real installation token seen in December 2026
SHA = "a" * 40
BASE = {"repo_full_name": "octo/repo"}


@pytest.mark.parametrize(
    ("model", "extra"),
    [
        (IndexRequest, {"repo_id": "b" * 24, "sha": SHA}),
        (AnalyzeRequest, {"base_sha": SHA, "head_sha": SHA}),
    ],
)
def test_accepts_current_length_tokens(model, extra) -> None:
    req = model(**BASE, token=TOKEN_383, **extra)
    assert req.token.get_secret_value() == TOKEN_383
    assert TOKEN_383 not in repr(req)  # still a secret


def test_rejects_absurdly_long_tokens() -> None:
    with pytest.raises(ValidationError):
        IndexRequest(**BASE, repo_id="b" * 24, sha=SHA, token="x" * 4097)


def test_fix_request_uses_the_same_limit() -> None:
    assert FixRequest.model_fields["token"].metadata == IndexRequest.model_fields["token"].metadata
