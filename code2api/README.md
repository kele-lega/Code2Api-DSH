# Code2Api DSH user guide

English | [中文](README.zh.md)

This independent DeepSeek Harness edition starts a local Web service and opens your browser. Code2Api operates the recommended service. Native DeepSeek configuration and the original model settings remain available.

## Download and launch

Choose one file for your computer in the [latest release](https://github.com/kele-lega/Code2Api-DSH/releases/latest). For Intel or AMD choose x64 on Windows and amd64 on Linux. On a Mac, check About This Mac for your chip. GitHub’s Source code downloads are for developers.

| Platform | Filename ending | Install and open |
| --- | --- | --- |
| 64-bit Windows 10/11 | `Windows-x64.exe` or `Windows-arm64.exe` | Double-click to install for the current user. Choose to launch or add a desktop shortcut at the last step. Reopen **Code2Api DSH** from Start. Requires Credential Manager and .NET Framework 4.8 or later. Windows 11 is recommended on Arm |
| macOS 13.5 or later | `macOS-arm64.pkg` for Apple silicon or `macOS-x64.pkg` for Intel | Double-click, authorize the installation and open **Code2Api DSH** in Applications. Unlock the login keychain |
| Debian / Ubuntu desktop | `Linux-amd64.deb` or `Linux-arm64.deb` | Open with the software installer or use a command below. Choose **Code2Api DSH** from the applications menu or run `code2api-dsh` |

Allow at least 3 GB of free space. The installers include Node.js 24.24.0 and application dependencies. You can launch without extracting source, installing Node.js or running npm. Account access and online models require a connection. Linux may download missing system packages during installation. Use a desktop browser, a terminal, a user D-Bus session and an unlocked Secret Service such as GNOME Keyring. Debian 12 or Ubuntu 22.04 or newer is recommended.

On Linux run this command from the download directory, substituting your actual filename for the v0.1.1 amd64 example. Use apt to resolve system dependencies. If they are already installed, you can also run `sudo dpkg -i ./Code2Api-DSH-0.1.1-Linux-amd64.deb`.

```sh
sudo apt install ./Code2Api-DSH-0.1.1-Linux-amd64.deb
```

**Verify the download** against `SHA256SUMS.txt` in the release. Run `Get-FileHash FILE -Algorithm SHA256` in PowerShell, `shasum -a 256 FILE` on macOS or `sha256sum FILE` on Linux. The Windows installer has no publisher signature and the macOS package has no Developer ID signature or notarization. Your OS may block installation. Keep OS security checks enabled. Stop if the origin or checksum is wrong.

**When you open the application**, the service listens on loopback, using port 3086 by default. It opens the workbench in your default browser. On Windows or Mac you can minimize the launcher, select 打开工作台 to reopen the workbench or 退出 to stop the service. On Linux keep the terminal open and press Ctrl+C to stop. Closing a browser tab may leave the service running. The initial project is `Code2Api Projects/deepseek-harness/default-workspace` under your home. Open your own projects in the workbench.

**Quit the workbench before installing an update or uninstalling.** Use Installed apps on Windows, move Code2Api DSH from Applications to the Trash on macOS or run `sudo apt remove code2api-dsh` on Linux. These actions preserve your projects and `.code2api-harness` under your home. Before handing over a computer, sign out, remove providers and review personal keys on the website. Earlier portable releases still use `start.cmd`, `start.command` or `bash start.sh` after extraction and require internet access for dependencies at first launch. Stop the portable version before opening an installed copy.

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

The profile lives in `.code2api-harness` under your home. The OS credential store protects the encryption key for managed channels and credentials saved through this edition's native settings. Passwords and one-time codes are transient. Keep secrets out of prompts, chats, environment files and project configuration. Programs and plugins running under your OS account can access your data. See the included SAFETY.md.

| Symptom | What to do |
| --- | --- |
| Credential store unavailable | Unlock the OS store. On Linux, use a desktop terminal connected to the user bus. Leave encrypted files intact |
| Login rejected or more verification required | Check the username, code and device clock. Passwords and authenticator codes are supported. If the site requires a browser challenge or passkey, create a personal key on the website and add a custom provider |
| Personal key unconfirmed | Check the pool, number of keys, expiration and credit. Resolve duplicate names and retry |
| Authentication failure or empty catalog | Verify pool, model access, URL and protocol. Sign in again or replace the key and run discovery |
| Rate limit, timeout or interrupted stream | Wait for pending tasks, reduce concurrency, check the connection or increase the timeout. Inspect actual file changes before resuming interrupted tools |
| Browser missing or port occupied | Stop the prior process and restart. Set CODE2API_PORT to a free port if needed. Explicit --no-open mode prints a local URL containing credentials. Keep it private |
| Installation interrupted | Close old processes. Check the processor, checksum and free space. On Linux use apt for system dependencies. For a portable release also check access to nodejs.org and registry.npmjs.org |

The workbench and panel start in Simplified Chinese. The top-right button switches panel language. Native language settings are separate. Share only redacted error categories, timestamps and status codes for diagnostics.
