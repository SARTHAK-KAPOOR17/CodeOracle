"""Run external tools safely: argv only (no shell), minimal env, hard timeout."""

import asyncio
import os
from dataclasses import dataclass

# Only these variables reach tool subprocesses: never INTERNAL_TOKEN, API keys or the Mongo URI.
_SAFE_ENV_KEYS = ("PATH", "LANG", "LC_ALL", "SYSTEMROOT", "TEMP", "TMP", "TMPDIR")
MAX_OUTPUT_BYTES = 50 * 1024 * 1024


class CommandTimeout(Exception):
    def __init__(self, name: str, timeout_sec: float) -> None:
        super().__init__(f"{name} timed out after {timeout_sec:.0f}s")


@dataclass(frozen=True)
class CommandResult:
    returncode: int
    stdout: bytes
    stderr: bytes


def safe_env(extra: dict[str, str] | None = None, home: str | None = None) -> dict[str, str]:
    env = {k: os.environ[k] for k in _SAFE_ENV_KEYS if k in os.environ}
    if home:
        env["HOME"] = home
    env.update(extra or {})
    return env


async def run_command(
    argv: list[str],
    *,
    cwd: str | None = None,
    env: dict[str, str] | None = None,
    timeout_sec: float = 60.0,
) -> CommandResult:
    """Run argv with a timeout; the process is killed (not left running) on timeout."""
    proc = await asyncio.create_subprocess_exec(
        *argv,
        cwd=cwd,
        env=env if env is not None else safe_env(),
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(proc.communicate(), timeout=timeout_sec)
    except TimeoutError:
        proc.kill()
        await proc.wait()
        raise CommandTimeout(os.path.basename(argv[0]), timeout_sec) from None
    return CommandResult(proc.returncode or 0, stdout[:MAX_OUTPUT_BYTES], stderr[:MAX_OUTPUT_BYTES])
