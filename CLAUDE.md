@AGENTS.md

# Claude-specific rules

## Subagent model policy

NEVER use the `fable` model for subagents/delegated agent work. Use `opus` instead. The only exception is when the user explicitly asks for fable in that specific request.
