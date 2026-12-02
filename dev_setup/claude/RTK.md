# RTK: Rust Token Killer

RTK is a CLI proxy that filters shell output before it reaches the model. CLAUDE.md, "Tools and environment", covers everyday use.

## Meta commands

These are RTK's own interface, so type them with the `rtk` prefix.

```bash
rtk gain              # Cumulative token savings
rtk gain --history    # Per-command history with savings
rtk discover          # Commands in Claude Code history that could have used RTK
rtk proxy <cmd>       # Run <cmd> raw, with no filtering
```

## Installation check

```bash
rtk --version         # Prints "rtk X.Y.Z"
rtk gain              # Runs without "command not found"
which rtk             # Shows the resolved binary
```

If `rtk gain` fails or behaves oddly, `PATH` may resolve to `reachingforthejack/rtk`, an unrelated "Rust Type Kit". Check `which rtk` and fix the `PATH` order.
