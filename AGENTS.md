# Repository agent instructions

These instructions are for any coding agent. An agent's own file (`CLAUDE.md`, `GEMINI.md`) imports this one and adds only what is specific to that agent.

- For sustain-loop timing, audio-sample loop analysis, or click/pumping diagnosis, read and follow `docs/skills/audio-loop-analysis/SKILL.md` and reuse its bundled browser script.

## Svelte MCP server

The Svelte MCP server gives comprehensive Svelte 5 and SvelteKit documentation. It is started with `npx -y @sveltejs/mcp` (stdio). `.mcp.json` declares it for the agents that read that file; connect it in your own agent's configuration otherwise. When it is available, use its tools as follows.

### 1. list-sections

Use this FIRST to discover all available documentation sections. Returns a structured list with titles, use_cases, and paths.
When asked about Svelte or SvelteKit topics, ALWAYS use this tool at the start of the chat to find relevant sections.

### 2. get-documentation

Retrieves full documentation content for specific sections. Accepts single or multiple sections.
After calling the list-sections tool, you MUST analyze the returned documentation sections (especially the use_cases field) and then use the get-documentation tool to fetch ALL documentation sections that are relevant for the user's task.

### 3. svelte-autofixer

Analyzes Svelte code and returns issues and suggestions.
You MUST use this tool whenever writing Svelte code before sending it to the user. Keep calling it until no issues or suggestions are returned.

### 4. playground-link

Generates a Svelte Playground link with the provided code.
After completing the code, ask the user if they want a playground link. Only call this tool after user confirmation and NEVER if code was written to files in their project.
