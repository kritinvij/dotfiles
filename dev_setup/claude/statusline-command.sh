#!/usr/bin/env bash

input=$(cat)

model=$(echo "$input" | jq -r '.model.display_name // "Unknown"')
effort=$(echo "$input" | jq -r '.effort.level // empty')
used=$(echo "$input" | jq -r '.context_window.used_percentage // empty')
five_pct=$(echo "$input" | jq -r '.rate_limits.five_hour.used_percentage // empty')
week_pct=$(echo "$input" | jq -r '.rate_limits.seven_day.used_percentage // empty')

# Build context window progress bar (20 chars wide)
cwd=$(pwd | sed "s|$HOME|~|")

if [ -n "$used" ]; then
  used_int=$(printf "%.0f" "$used")
  filled=$(( used_int * 20 / 100 ))
  empty=$(( 20 - filled ))
  bar=""
  # A while loop, because macOS `seq 1 0` prints "1 0" and would add 2 extra blocks.
  i=0; while [ $i -lt $filled ]; do bar="${bar}█"; i=$((i+1)); done
  i=0; while [ $i -lt $empty ]; do bar="${bar}░"; i=$((i+1)); done
  ctx_part=$(printf "%s \033[0;33m%d%%\033[0m" "$bar" "$used_int")
else
  ctx_part=""
fi

# Build rate limit section
rate_part=""
if [ -n "$five_pct" ]; then
  five_int=$(printf "%.0f" "$five_pct")
  # Color: green < 50%, yellow 50-79%, red >= 80%
  if [ "$five_int" -ge 80 ]; then
    rate_part=$(printf "\033[38;5;124m5h:%d%%\033[0m" "$five_int")
  elif [ "$five_int" -ge 50 ]; then
    rate_part=$(printf "\033[38;5;166m5h:%d%%\033[0m" "$five_int")
  else
    rate_part=$(printf "\033[38;5;136m5h:%d%%\033[0m" "$five_int")
  fi
fi
if [ -n "$week_pct" ]; then
  week_int=$(printf "%.0f" "$week_pct")
  if [ "$week_int" -ge 80 ]; then
    week_str=$(printf "\033[38;5;124m7d:%d%%\033[0m" "$week_int")
  elif [ "$week_int" -ge 50 ]; then
    week_str=$(printf "\033[38;5;166m7d:%d%%\033[0m" "$week_int")
  else
    week_str=$(printf "\033[38;5;136m7d:%d%%\033[0m" "$week_int")
  fi
  [ -n "$rate_part" ] && rate_part="$rate_part $week_str" || rate_part="$week_str"
fi

# Assemble output
output=$(printf "\033[0;36m%s\033[0m" "$model")
[ -n "$effort" ] && output="$output $(printf "\033[0;35m[%s]\033[0m" "$effort")"
[ -n "$ctx_part" ] && output="$output  $ctx_part"
[ -n "$rate_part" ] && output="$output  $rate_part"
output="$output  \033[38;5;64m$cwd\033[0m"

# ADHD mode: on by default, off when ~/.claude/adhd-state/<session_id>.off exists
sid=$(echo "$input" | jq -r '.session_id // empty')
if [ -n "$sid" ] && [ -f "$HOME/.claude/adhd-state/$sid.off" ]; then
  output="$output  \033[2mADHD:off\033[0m"
else
  output="$output  \033[38;5;64mADHD:on\033[0m"
fi

printf "%b" "$output"
