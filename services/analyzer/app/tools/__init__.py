"""Static analysis tools. Each module has a pure `normalize()` and an async `run()`."""


class ToolError(Exception):
    """A tool failed. The message must not contain source code, secrets or tokens."""
