---
kind: upgrade-guide
description: "Code2Api DSH for Linux opens the desktop app directly and removes the old launcher script."
---

# Code2Api DSH on Linux uses a single application entry

English | [中文](guide.zh.md)

## Change

The Code2Api DSH 0.1.2 Debian package installs a shell launcher at `/usr/bin/code2api-dsh`. In 0.1.3 the applications menu launches the graphical executable directly. The package no longer installs that script. Existing menu entries managed by the package update automatically.

## Migration

1. If you created a custom shortcut that runs `/usr/bin/code2api-dsh`, replace its command with `/opt/code2api-dsh/code2api-desktop`. For a desktop entry, set `Terminal=false`.
2. Launch **Code2Api DSH** from the applications menu or the updated shortcut. The workbench opens without a terminal. Launch it again to bring the same window to the front.
