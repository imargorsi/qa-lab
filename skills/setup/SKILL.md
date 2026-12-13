---
description: Get QA Pilot ready on this machine — checks Node, installs the bundled Playwright packages and downloads Chromium. Use when the tester asks to set up QA Pilot, or when another QA Pilot command reports that Playwright or Chromium is missing.
---

# Set up QA Pilot

Run QA Pilot commands as `QA_PILOT_DATA="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/cli/qa-pilot.mjs" <command>`. `qa-pilot` is not a command on PATH: every `qa-pilot …` below means exactly that line.

1. Run `qa-pilot doctor` and show the tester the result.
2. If anything is missing, tell them in one line what will be installed (the Playwright packages and, the first time, Chromium, about 300 MB) and ask before running `qa-pilot doctor --fix`.
3. Run `qa-pilot doctor` again and confirm every line is ticked.
4. If Node is too old or `npm` is missing, stop and tell them to install Node 20 or newer from nodejs.org; don't try to install Node yourself.

When everything passes, tell them they can start a test with `/qa-lab:test-feature`, or by describing the feature and URL they want tested.
