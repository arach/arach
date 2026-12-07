---
name: mcp-ship
description: Build and deploy MCP servers and SEP-1865 MCP Apps across every installed ADE from one manifest or ad-hoc command — Antigravity, Claude Code, Claude Desktop, T3 Code, Cursor, Codex, OpenCode, Hermes, and Zed. Use when packaging a project's MCP server into multi-ADE plugins, registering a local or hosted MCP server across your tools, or inspecting which ADEs are installed on a machine.
---

# MCP Ship

Write one declarative `mcp-ship.json` (or pass a command/URL inline) and ship
your MCP server, SEP-1865 MCP Apps UI env, instructions, and skills across
every ADE you use without hand-editing nine different config formats.

## Run it

Resolve `mcp-ship` from `PATH`. If it is missing, run the bundled script with
Bun or link it onto `PATH` once:

```sh
bun <this skill's directory>/mcp-ship.ts --help
ln -sf "<this skill's directory>/mcp-ship.ts" "$HOME/.local/bin/mcp-ship"
```

Zero external dependencies — requires Bun and runs on macOS and Linux.

## Supported hosts

| Host | Aliases | MCP Apps UI (`uiEnv`) | Config / Bundle Target |
| --- | --- | --- | --- |
| `antigravity` | `agy` | Yes | `~/.gemini/config/plugins/<id>` (`plugin.json` + `mcp_config.json`) |
| `claude` | `claude-code` | No (`cliEnv`) | `claude mcp add --scope user` / `.claude-plugin` |
| `claude-desktop` | — | Yes | `~/Library/Application Support/Claude/claude_desktop_config.json` + `.mcpb` v0.3 |
| `t3` | `t3-code` | Yes | `~/.t3/userdata/settings.json` + `~/.t3/skills/` |
| `cursor` | — | Yes | `~/.cursor/mcp.json` + `~/.cursor/skills/` + `.cursor/rules/*.mdc` |
| `codex` | — | No (`cliEnv`) | `codex mcp add` / `config.toml` |
| `opencode` | — | No (`cliEnv`) | `~/.config/opencode/opencode.json` (`mcp.<name>`) + `~/.config/opencode/skills/` |
| `hermes` | — | No (`cliEnv`) | `~/.hermes/config.yaml` (`mcp_servers`) + `~/.hermes/skills/` |
| `zed` | — | No (`cliEnv`) | `~/.config/zed/settings.json` (`context_servers`, JSONC-safe) |

## Common workflows

### 1. Inspect installed ADEs on this machine

```sh
mcp-ship hosts
mcp-ship hosts --json
```

### 2. Package a repository's MCP App or server for all 8 ADEs

```sh
mcp-ship init my-app --name "My App" --command my-app
mcp-ship build
mcp-ship deploy --dry-run
mcp-ship deploy
```

`mcp-ship init` writes `mcp-ship.json` plus starter `plugins/shared/AGENTS.md`
and `plugins/shared/skills/<id>/SKILL.md`. Edit `mcp-ship.json` to set
`server.args`, `server.uiEnv` (applied on UI-capable hosts like Antigravity,
Claude Desktop, T3 Code, and Cursor), `server.cliEnv`, optional `hosted.url`,
`skills`, and `icon`.

`mcp-ship build` generates all 8 ADE bundles under `plugins/` plus
`plugins/manifest.index.json`.

`mcp-ship deploy` builds the bundles, syncs Antigravity's plugin folder and
skill directories (`t3`, `cursor`, `opencode`, `hermes`), and merges the MCP
server config into every detected host. Pass `--host t3 --host claude-desktop`
to target specific hosts, `--dry-run` to preview, or `--force` to overwrite an
existing conflicting entry.

### 3. Register any MCP server ad hoc (no manifest required)

```sh
# Local stdio binary across all detected hosts
mcp-ship register lattices -- lats mcp

# Different env on UI-capable vs CLI hosts
mcp-ship register my-app --ui-env MY_APP_UI=1 --cli-env MY_APP_UI=0 -- my-app mcp

# Remote HTTP MCP server
mcp-ship register linear --url https://mcp.linear.app/mcp --dry-run
```

## Safety rules

- Existing config files are always backed up to `<path>.mcp-ship-backup` before
  modification.
- Conflicting entries with the same server name are skipped unless `--force` is
  passed.
- YAML comments in `~/.hermes/config.yaml` and JSONC comments in Zed's
  `settings.json` are preserved when inserting new entries.
- Auto-detect mode only touches hosts already present on disk; pass `--host`
  explicitly to pre-seed a host before its first launch.
