# Code2Api DSH User Guide

English | [中文](README.zh.md)

Code2Api DSH is a standalone desktop app built on DeepSeek Harness. It opens directly to a Simplified Chinese workspace. Sign in to have Code2Api configure a personal key and list your models, or add a third-party provider. Code2Api operates its own relay service.

## Download and launch

Use a GitHub account with repository access. Choose an installer under Assets on the [latest release](https://github.com/kele-lega/Code2Api-DSH/releases/latest). GitHub also attaches source archives for developers.

| System | File | Installation |
| --- | --- | --- |
| 64-bit Windows 10 or 11 | `Windows-x64.exe` for Intel or AMD, `Windows-arm64.exe` for Windows on Arm | Run the installer. You can create a desktop shortcut at the last step or open **Code2Api DSH** from Start |
| macOS 13.5 or later | Check About This Mac. Use `macOS-arm64.pkg` for Apple silicon and `macOS-x64.pkg` for Intel | Open the package, authorize installation and launch **Code2Api DSH** from Applications |
| Debian or Ubuntu desktop | `Linux-amd64.deb` for Intel or AMD, `Linux-arm64.deb` for ARM64 | Use the graphical package installer or the command below, then open **Code2Api DSH** from the applications menu |

The installer includes Electron, Node.js 24.24.0 and application dependencies. Allow at least 4 GB of free space. The app runs in its own window. Closing the main window stops the local service. You can use an existing project or the default `Code2Api Projects/deepseek-harness/default-workspace` under your home directory.

For Linux, use Debian 12, Ubuntu 22.04 or a newer desktop distribution with user D-Bus and an unlocked Secret Service such as GNOME Keyring. The package manager may need internet access to install system libraries. Run this in your downloads directory with the appropriate version and architecture.

```sh
sudo apt install ./Code2Api-DSH-0.1.2-Linux-amd64.deb
```

If all dependencies are present, `sudo dpkg -i ./Code2Api-DSH-0.1.2-Linux-amd64.deb` also works. Run the installed app as your regular desktop user.

Compare your download to `SHA256SUMS.txt` on the release page. Use `Get-FileHash filename -Algorithm SHA256` in Windows PowerShell, `shasum -a 256 filename` on Mac or `sha256sum filename` on Linux. The Windows installer has no publisher signature. The Mac package lacks Developer ID signing and notarization. The OS may block installation. Keep security checks enabled and stop if the source or checksum is wrong.

## Sign in for the first time

1. Launch the app and use **Sign in to Code2Api** at the lower left or the sign-in action near the composer. If you have a working native model, you can also continue your session directly.
2. Check the service domain `api.kelelega.top` and enter your member username and password. Enter your authenticator code if prompted. You can also [register](https://api.kelelega.top/sign-up).
3. Choose a **default group**, review its multiplier, your balance and [pricing](https://api.kelelega.top/hub?view=models), then choose **Continue**. The app reuses a matching personal key for this installation, account and group or creates one. A new key draws on your account quota with no separate cap or expiry. Manage keys in [My keys](https://api.kelelega.top/hub?view=keys).
4. Pick a **default model** and confirm. The app remembers your choice across launches. After signing back into the same account, confirm the same group to reuse the model if it is still available.
5. Choose a workspace and try “Read this project and explain how to start it and run the tests.” The app starts with read-only permissions. Grant workspace writes as needed and keep approvals for commands and sensitive actions. The active policy determines whether individual edits need confirmation.

## Accounts and usage

Select your account at the lower left to see the balance, daily requests, spend, tokens and limits returned by the service. **Refresh** queries member data again. The app shows raw quota for other units. The service records determine billing. A green indicator means that model discovery succeeded during this run. Inference still depends on available quota.

- **Change default group** connects another group for your account. Pick a model the first time you use a group or if its previous default is unavailable.
- **Providers and default model** sets the model for new sessions. To switch in the current conversation, select the model name by the composer and choose **Model**. That choice stays in this conversation. Review whether the new service should receive the existing context before switching providers.
- **Sign out / switch** clears the local member session and associated providers, then requests session revocation. Third-party providers remain available. Sign in again after expiry. Manually choose an available model for conversations whose provider was removed.
- **Reset** clears custom providers, member login and group model preferences. Workspaces, conversations and other native settings remain. Signing out, removing a provider or resetting keeps server-side personal keys. Before handing over a device, disable the relevant keys on the site and review active sessions.

## Advanced settings

Open **Advanced settings** from the account panel or the conversation model menu. The latter targets the current custom model. Check the provider and model before editing. Saving parameters leaves the default model unchanged.

| Tab | Controls | Scope |
| --- | --- | --- |
| Model | Context window, maximum output, temperature, image input and supported reasoning levels | One model on one provider. Leave fields blank for automatic values. **Use provider defaults** clears this model's overrides |
| Subagent | Inherit the main session's model or specify a default, with an optional pool | New independent subagents. Existing sessions and forks retain their own selection |
| Connection | Timeout from 5 to 1800 seconds and 0 to 5 retries | All models on that provider. Set retries to zero to disable automatic retries |

The app displays any advertised context and output limits. With a known window and an explicit output size, the estimated input budget subtracts that output size from the window. The context window includes history, tool results and output. Maximum output must be smaller than a known window. Only enter values supported by the provider. A larger local budget cannot increase server limits. **Reasoning levels** declares available choices. Select the actual effort in your conversation. Blank fields allow detection, which can leave capabilities unknown.

An independent task without an explicit model uses the default subagent model. Enable the model pool to allow the agent to explicitly select from up to 64 checked models. This is off by default. Cross-provider tasks send the assigned content to the selected provider and consume its quota. Parameter changes apply to subsequent requests. Replacing keys or removing a provider cancels old connections.

## Other model services

Choose **Use another provider** from sign-in or **Add provider** in the providers panel. Presets include OpenAI, the official DeepSeek API, Anthropic and OpenRouter. You can also add a custom endpoint. Enter a separate key for each provider. OpenAI-compatible endpoints can use Chat Completions or Responses. Anthropic uses Messages.

Testing or refreshing a connection requests the model catalog. If the provider has no catalog, enter a documented model ID manually. To change an address or protocol, enter the key again and save a separate provider. Existing conversations keep their original provider. Native model settings, agent presets, configuration files and plugins remain available in **Settings**.

## Security and troubleshooting

Data lives under `.code2api-harness` in your home directory. System credential storage protects the encryption key. Passwords and one-time codes are never persisted. Login credentials travel over HTTPS to Code2Api. When you submit a task, your chosen service receives context that can include project content, paths and tool output. Review plugin sources. Share only redacted timestamps, status codes and error categories when troubleshooting. See the bundled SAFETY.md for details.

| Symptom | Action |
| --- | --- |
| Credential storage unavailable | Unlock the Mac login keychain, Windows Credential Manager or Linux keyring. Keep existing encrypted files |
| Sign-in rejected or additional verification needed | Check your account, authenticator code and clock. The app supports member passwords and time-based codes. For web challenges or passkey-only accounts, create a personal key on the site and use a custom provider |
| Personal key cannot be verified | Check group membership, key limits, duplicate names, expiry and quota before trying again |
| Missing models or authentication errors | Check the group, permissions, endpoint and protocol. Reauthenticate or update the key, then test and refresh |
| Rate limiting, timeout or interruption | Let active tasks finish, reduce concurrency and check the network and timeout. Check which tools ran before continuing |
| Startup or installation fails | Quit the old version. Check your architecture, checksum, disk space and directory permissions. If you set a fixed port, check whether it is already in use |

**Quit the app before updating or uninstalling.** Install the matching newer package to update. Uninstall through Installed apps on Windows, move the app to Trash on macOS or run `sudo apt remove code2api-dsh` on Linux. This preserves projects and configuration under your home directory. Use the language switch at the top right of the panel or the general language settings to change languages.
