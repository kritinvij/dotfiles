---
name: claude-config
description: Rules for changing Claude Code configuration. Use when editing ~/.claude.json or ~/.claude/settings.json, adding or removing MCP servers or plugins, toggling skills, or changing permissions.
type: process
---

All Claude config lives at user scope, in `~/.claude/` and `~/.claude.json`. Never write project scope, even when a plugin skill suggests a project `.claude/settings.json`.

| Config | Where |
|---|---|
| MCP servers | `~/.claude.json` top-level `mcpServers`, via `claude mcp add -s user ...` |
| Permissions, hooks, env, plugins, skill toggles | `~/.claude/settings.json` |

## Commands that default to project scope

- `claude mcp add` defaults to local scope, which is tied to the current folder. Always pass `-s user`.
- `claude plugin install` and `enable` write to the current folder's settings. Run them from `~`, where that file is `~/.claude/settings.json`, or pass `--scope user`.
- `/skills` saves toggles to the current folder's `.claude/settings.local.json`. Move each `skillOverrides` entry into `~/.claude/settings.json`, then remove that project file.

## Never

- Create a `.claude/` folder, `settings.local.json`, or `.mcp.json` inside a project repo.
- Add permissions to project settings. When a permission prompt fires mid-session, add the rule to `permissions.allow` in `~/.claude/settings.json`.

## Skill toggles

`skillOverrides` in `~/.claude/settings.json` maps a skill name to `"off"`, which hides it, or `"name-only"`, which lists only its name at startup. Use `twg skills quarantine <name>` for `twg` skills, so refreshes don't restore them.
