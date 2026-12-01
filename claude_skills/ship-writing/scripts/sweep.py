#!/usr/bin/env python3
"""Pattern sweep for a draft: dashes, banned words, filler, long sentences.

Usage: sweep.py <draft.md>
Prints one finding per line, then a summary. Exit code 1 when findings exist.
Rules mirror references/writing-style.md. The sweep catches patterns only.
The self-audit in SKILL.md still checks everything a pattern can't.
"""
import re
import sys

BANNED = [
    "leverage", "utilize", "facilitate", "commence", "initiate", "delve",
    "dive into", "unpack", "robust", "seamless", "powerful", "effortless",
    "comprehensive", "pivotal", "transformative", "groundbreaking",
    "game-changing", "revolutionary", "world-class", "next-generation",
    "cutting-edge", "intricate", "holistic", "myriad", "plethora", "realm",
    "landscape", "foster", "testament to", "underscores", "actionable",
    "learnings", "best practices", "at its core", "synergy", "paradigm shift",
    "significant shift", "prior to", "subsequent to", "serves as",
    "functions as", "acts as", "load-bearing", "heavy lifting",
    "belt and suspenders", "throughline", "the whole game", "lean into",
    "double-click on", "pave the way", "shed light on", "note that",
    "worth noting", "it is important to note", "cannot be overstated",
    "at the end of the day", "let's break it down", "sit with",
    "in order to", "is able to", "due to the fact that", "a number of",
    "at this point", "in terms of", "with regard to", "going forward",
    "basically", "essentially", "actually", "simply", "just", "really",
    "quite", "fairly", "arguably", "could potentially", "good question",
    "great catch", "short answer", "here's what i found", "in summary",
    "hope this helps", "let me know if you have questions",
]
PIVOTS = [r"\bnot just\b", r"\bnot only\b", r"\bnot \w+, but\b"]
MAX_WORDS = 25


def prose_lines(text):
    in_code = False
    in_front = False
    for n, line in enumerate(text.splitlines(), 1):
        if n == 1 and line.strip() == "---":
            in_front = True
            continue
        if in_front:
            in_front = line.strip() != "---"
            continue
        if line.strip().startswith("```"):
            in_code = not in_code
            continue
        if not in_code:
            yield n, line


def main(path):
    text = open(path, encoding="utf-8").read()
    findings = []
    for n, line in prose_lines(text):
        low = line.lower()
        for ch, name in (("—", "em dash"), ("–", "en dash")):
            if ch in line:
                findings.append((n, name, line.strip()))
        for word in BANNED:
            if re.search(r"(?<![\w-])" + re.escape(word) + r"(?![\w-])", low):
                findings.append((n, f"banned: {word}", line.strip()))
        for pat in PIVOTS:
            if re.search(pat, low):
                findings.append((n, "contrast pivot", line.strip()))
        for sent in re.split(r"(?<=[.!?])\s+", line):
            words = len(sent.split())
            if words > MAX_WORDS:
                findings.append((n, f"sentence has {words} words", sent[:80]))
    for n, rule, snippet in findings:
        print(f"line {n}: {rule}: {snippet[:100]}")
    if findings:
        print(f"{len(findings)} findings")
        return 1
    print("✓ no issues")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: sweep.py <draft.md>")
    sys.exit(main(sys.argv[1]))
