---
name: i-have-adhd
description: 'Turn the ADHD reply shaping back on after "stop adhd mode". The rules themselves live in ~/.claude/CLAUDE.md, "Chat replies", and are on by default in every session. Invoke with /i-have-adhd.'
license: MIT
metadata:
  tags: "ADHD, Output Style, Productivity, Formatting"
  category: "productivity"
---

# i-have-adhd

The ADHD reply rules are on by default, and their only home is `~/.claude/CLAUDE.md`, "Chat replies". This skill holds no copy of them.

When the user invokes this skill:

1. Delete `~/.claude/adhd-state/<session-id>.off` if it exists. The session ID is the folder directly above `scratchpad` in this session's scratchpad path.
2. Confirm in one line: "ADHD mode is on."
3. Follow the Content rules in CLAUDE.md again for the rest of the session.
