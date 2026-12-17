# Code2Api DSH user guide

English | [中文](README.zh.md)

This independent DeepSeek Harness edition starts a local Web service and opens your browser. Code2Api operates the recommended service. Native DeepSeek configuration and the original model settings remain available.

## Download and launch

Choose your OS and processor in [Releases](https://github.com/kele-lega/Code2Api-DSH/releases). Use x64 for most Intel and AMD computers. Use arm64 for Apple silicon, Windows on Arm and 64-bit ARM Linux. The universal installer downloads the matching Node.js at first launch. The source archive is for developers.

Extract the entire Code2Api-DSH directory to a writable location with a short path. Leave the included Node.js archive intact. The launcher verifies the SHA-256 of Node.js 24.24.0 and extracts it for your account. Each installer needs internet access for the locked dependencies on first launch. Allow 2 GB. The system Node installation stays intact. Open the same launcher on subsequent runs.

| Platform | Launch | Requirements |
| --- | --- | --- |
| macOS | Double-click `start.command`. If the file has lost its executable bit, run `bash start.sh` | Apple silicon or Intel, unlocked login keychain |
| Windows | Extract under your local user directory and open `start.cmd` | Credential Manager, PowerShell, curl.exe and tar.exe. Use 64-bit Windows 11 where possible |
| Linux | Run `bash start.sh` in the extracted directory | x64 or ARM64, a glibc desktop, curl, tar, sha256sum, D-Bus and an unlocked Secret Service such as GNOME Keyring. Terminal support depends on native bwrap or Landlock support |

This online installer is unsigned and has no macOS notarization. Check the source and checksum. Your keychain may ask for access on first use. Review any OS warning and keep security checks enabled.

Keep the terminal open. The service binds to loopback on port 3086 by default. Press Ctrl+C to stop it. Restart for a new browser entry. The initial project directory is `Code2Api Projects/deepseek-harness/default-workspace` under your home. Open your own project in the UI.

## Sign in for the first time

1. Click **Code2Api** and enter your member username and password after checking the service domain `api.kelelega.top`. [Create an account](https://api.kelelega.top/sign-up) if needed. Enter your authenticator code if prompted.
2. Check your balance, today's usage and available pools. Review prices in the [dashboard](https://api.kelelega.top/hub?view=models). Ask your administrator for credit if your balance is zero.
3. Choose a pool and connect. The app searches for the Harness key for this account, installation and pool. If missing, it creates a personal key with access to the account budget and no separate limit or expiration. You can set a budget, expiration or disable the key later on the dashboard.
4. Choose a model and select **Use this model**. The page reloads with the new default. Review the upstream preview notice on first run. Select a workspace and describe the task.
5. First ask for a review and plan. The initial mode is **read only**. Grant workspace write permission as needed and retain risky operation approvals. Ordinary edits in writable workspaces follow the native permission policy.

## Accounts and usage

The top bar shows the member and default provider. Open it and click the member name to refresh balance, today's requests, spend and tokens. USD uses the server's conversion rate. Other currencies show raw quota units. The composer shows the current chat model. Refer to server records for charges.

**Sign out / switch** removes this member's local credentials and associated providers and requests session revocation. Sign in again to switch accounts. Sign-out, removal and reset preserve server-side personal keys. Disable or delete old Harness keys under [My keys](https://api.kelelega.top/hub?view=keys). Review active sessions after an offline sign-out.

## Other providers

Select **Use another provider** or **Add provider**. Choose OpenAI, DeepSeek, Anthropic, OpenRouter or a custom URL. Provide a personal key for each service. Changing a URL or protocol requires a fresh key and creates a separate provider. Existing chats retain their original destination.

- **Test model listing** requests only the catalog. A successful catalog request says nothing about inference credit or individual model availability. You can save a single model ID manually if discovery is unavailable.
- **Advanced parameters** covers timeout, retry count, context, maximum output, temperature, image input and reasoning levels. Follow provider documentation. Missing capabilities appear as unknown. Overrides apply across this provider's models.
- Use the composer to switch an active chat. Check that sharing its context with the next provider is appropriate. Default changes only apply to new chats.
- **Reset** removes local managed providers and the member session. It preserves workspaces, project files, chat history and native custom settings. **Native settings** lets you configure models and plugins with the upstream controls.

## Security and troubleshooting

The recommended provider appears by default. Submitting the sign-in form sends your username and password over HTTPS to api.kelelega.top. Connecting a pool uses a key name derived from a random installation ID and a hash of the pool name. Refreshing usage requests member data from that site. Sending a task shares chat context, potentially including file contents, paths and tool results, with the selected model provider. Cancel running tasks and sign out or remove the provider to stop sending. These actions preserve data already sent and server-side personal keys.

The profile lives in `.code2api-harness` under your home. The OS credential store protects the encryption key for managed channels and credentials saved through this edition's native settings. Passwords and one-time codes are transient. Keep secrets out of prompts, chats, environment files and project configuration. Programs and plugins running under your OS account can access your data. See the included SAFETY.zh.md.

| Symptom | What to do |
| --- | --- |
| Credential store unavailable | Unlock the OS store. On Linux, use a desktop terminal connected to the user bus. Leave encrypted files intact |
| Login rejected or more verification required | Check the username, code and device clock. Passwords and authenticator codes are supported. If the site requires a browser challenge or passkey, create a personal key on the website and add a custom provider |
| Personal key unconfirmed | Check the pool, number of keys, expiration and credit. Resolve duplicate names and retry |
| Authentication failure or empty catalog | Verify pool, model access, URL and protocol. Sign in again or replace the key and run discovery |
| Rate limit, timeout or interrupted stream | Wait for pending tasks, reduce concurrency, check the connection or increase the timeout. Inspect actual file changes before resuming interrupted tools |
| Browser missing or port occupied | Stop the prior process and restart. Set CODE2API_PORT to a free port if needed. Explicit --no-open mode prints a local URL containing credentials. Keep it private |
| Installation interrupted | Check access to nodejs.org and registry.npmjs.org. Verify write access, extract the whole archive and run the launcher again |

The workbench and panel start in Simplified Chinese. The top-right button switches panel language. Native language settings are separate. Share only redacted error categories, timestamps and status codes for diagnostics.
