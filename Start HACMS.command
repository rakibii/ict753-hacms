#!/bin/bash
# Double-click on a Mac to run HACMS (70% milestone build) on http://localhost:3000.
# scripts/start.sh does the work; this file only opens it in a Terminal window.
cd "$(dirname "$0")" || exit 1
bash scripts/start.sh
status=$?
if [ "$status" -ne 0 ] && [ "$status" -ne 130 ]; then
  printf '\nHACMS did not start; the message above says why. Press Return to close this window. '
  read -r _
fi
