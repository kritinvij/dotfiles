#!/bin/bash
# Fills iTerm2 rich tab lines: user.branch and user.claudeTask. Never blocks Claude.
IT2=/Applications/iTerm.app/Contents/Resources/utilities/it2
[ -n "$ITERM_SESSION_ID" ] && [ -x "$IT2" ] || exit 0
S=${ITERM_SESSION_ID#*:}

input=$(cat)
event=$(jq -r '.hook_event_name // empty' <<<"$input")
cwd=$(jq -r '.cwd // empty' <<<"$input")

set_var() { "$IT2" session set-var "$1" "$2" --session "$S" >/dev/null 2>&1; }

branch=$(git -C "${cwd:-.}" branch --show-current 2>/dev/null)
repo=$(basename "$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null)")

(
  [ -n "$branch" ] && set_var user.branch "$repo:$branch" || set_var user.branch "${cwd##*/}"
  if [ "$event" = "UserPromptSubmit" ]; then
    # First line of the prompt, trimmed, so the tab shows what this session is doing.
    task=$(jq -r '.prompt // empty' <<<"$input" | head -1 | cut -c1-60)
    [ -n "$task" ] && set_var user.claudeTask "$task"
  fi
  # Claude Code re-sends a status dot on each event; wait so this clear lands after it.
  sleep 1
  "$IT2" session set-status --dot-color "" --session "$S" >/dev/null 2>&1
) &
exit 0
