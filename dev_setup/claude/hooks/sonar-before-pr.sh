#!/bin/bash
# PreToolUse hook: block non-draft `gh pr create` and `gh pr ready` in Gradle repos until the Sonar check
# has run for the current HEAD (scripts/sonar_run.py records it).

input=$(cat)
command=$(echo "$input" | jq -r '.tool_input.command // ""')
cwd=$(echo "$input" | jq -r '.cwd // ""')

# Only a statement that starts with `gh pr create` or `gh pr ready`, so quoted mentions pass.
stmt=$(echo "$command" | sed 's/[;&|][;&|]*/\n/g' | sed 's/^[[:space:]]*//' | sed 's/^cd [^&]*&&[[:space:]]*//' \
  | grep -E '^gh[[:space:]]+pr[[:space:]]+(create|ready)\b' | head -1)
[[ -n "$stmt" ]] || exit 0
# A draft PR may open before a slow Sonar scan finishes; `gh pr ready` is gated instead.
# `gh pr ready --undo` turns a PR back into a draft, so it needs no check.
echo "$stmt" | grep -qE '^gh[[:space:]]+pr[[:space:]]+create\b.*[[:space:]](--draft|-d)\b' && exit 0
echo "$stmt" | grep -qE '^gh[[:space:]]+pr[[:space:]]+ready\b.*--undo\b' && exit 0

# `cd <dir> && gh pr create` runs in <dir>, not in the hook's cwd.
cd_dir=$(echo "$command" | sed -nE 's/^[[:space:]]*cd[[:space:]]+([^&;]+[^[:space:]&;])[[:space:]]*&&.*/\1/p' | head -1)
[[ -n "$cd_dir" ]] && cwd="${cd_dir/#\~/$HOME}"

root=$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null) || exit 0
[[ -f "$root/build.gradle" || -f "$root/settings.gradle" || -f "$root/build.gradle.kts" || -f "$root/settings.gradle.kts" ]] || exit 0

head_sha=$(git -C "$root" rev-parse HEAD)
marker="$HOME/.claude/state/sonar-checked/$(echo -n "$root" | shasum | cut -c1-16)"
[[ -f "$marker" && "$(cat "$marker")" == "$head_sha" ]] && exit 0

cat >&2 <<EOF
BLOCKED: Sonar check has not run for HEAD ($head_sha) in $root.
Run the java-pr-gate skill before this PR opens. Its steps 1 to 4 run the Sonar check, and step 5 is the review pass.
After an exit-0 sonar-local-check run, record it: python3 ~/.claude/scripts/sonar_run.py --mark $root
A new commit needs a new record. Then retry. A draft PR (gh pr create --draft) can open before the scan finishes.
EOF
exit 2
