---
kind: upgrade-guide
description: "Code2Api DSH 0.1.8 requires a gateway that supports client authorization for member sign-in."
---

# Code2Api DSH member sign-in uses group authorization

English | [中文](guide.zh.md)

## Change

Code2Api DSH 0.1.6 creates a personal key for each group connected on each device. Version 0.1.7 exchanges the login session for a short-lived group ticket. Earlier gateways cannot serve member requests from the new client. Manual providers keep their existing keys.

## Migration

1. Site operators must enable `POST /api/hub/self/dsh` on the gateway before distributing 0.1.8. Version 0.1.8 uses the same group backup settings as ordinary requests.
2. Upgrade and launch the app. When it first reads the encrypted `code2api/channels.v1` file, it removes local member keys and retains group, model and reasoning settings. Sign in if you previously signed out.
3. Send a message. Check that request history shows **DSH client** and **My keys** has no new entries. Older devices can still use their `Harness-` keys. Once no apps depend on a key, the account holder can disable it.
