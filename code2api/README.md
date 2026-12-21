# Code2Api DSH User Guide

English | [中文](README.zh.md)

Code2Api DSH is a standalone desktop app built on DeepSeek Harness. It opens directly to a Simplified Chinese workspace. Sign in to connect a group and select a model automatically without creating a personal key. You can also add a third-party provider. Code2Api operates its own relay service.

By default, new chats show the ink landscape and conversations use a plain background. In **Settings → Workspace background**, choose a local JPG, PNG or WebP image up to 16 MB and 40 megapixels. Preview the sizing, alignment and transparency, then select **Save background**. At 0% the image is fully visible and at 100% it is hidden. **Show in conversations too** keeps transparency at 80% or higher in conversations. The app stores a still copy on this device. **Restore default** removes the copy and restores the landscape. Your original stays intact.

## Download and launch

Choose your version on [GitHub Releases](https://github.com/kele-lega/Code2Api-DSH/releases) and download an installer from Assets. The source archives are for developers.

**Before upgrading from 0.1.4 or earlier**, check the release notes for member access. Version 0.1.8 requires a gateway that supports DSH client authorization. If you use member sign-in, keep your current version until the service enables it. On first launch, the new app removes old member keys from its local configuration. This leaves the keys on the server intact.

| System | File | Installation |
| --- | --- | --- |
| 64-bit Windows 10 or 11 | `Windows-x64.exe` for Intel or AMD, `Windows-arm64.exe` for Windows on Arm | Run the installer and open **Code2Api DSH** from Start |
| macOS 13.5 or later | Check About This Mac. Use `macOS-arm64.pkg` for Apple silicon and `macOS-x64.pkg` for Intel | Open the package, authorize installation and launch **Code2Api DSH** from Applications |
| Debian or Ubuntu desktop | `Linux-amd64.deb` for Intel or AMD, `Linux-arm64.deb` for ARM64 | Use the graphical package installer or the command below, then open **Code2Api DSH** from the applications menu |

The installer includes Electron, Node.js 24.24.0 and application dependencies. Allow at least 4 GB of free space. The app opens one workbench window without a terminal. Launching it again brings that window to the front. Closing it stops the local service. You can use an existing project or the default `Code2Api Projects/deepseek-harness/default-workspace` under your home directory.

On Windows, enter a folder on the **Choose Install Location** page or select **Browse** to pick another drive, for example `D:\Code2Api DSH`. Upgrades use your previous location by default. Changing the folder leaves your projects and preferences in place. The minimize, maximize or restore, and close buttons sit in the top right of the workspace. Drag an empty part of the header to move the window or double-click it to maximize or restore.

For Linux, use Debian 12, Ubuntu 22.04 or a newer desktop distribution with user D-Bus and an unlocked Secret Service such as GNOME Keyring. The package manager may need internet access to install system libraries. Run this in your downloads directory with the appropriate version and architecture.

```sh
sudo apt install ./Code2Api-DSH-0.1.8-Linux-amd64.deb
```

If all dependencies are present, `sudo dpkg -i ./Code2Api-DSH-0.1.8-Linux-amd64.deb` also works. Run the installed app as your regular desktop user.

Compare your download to `SHA256SUMS.txt` on the release page. Use `Get-FileHash filename -Algorithm SHA256` in Windows PowerShell, `shasum -a 256 filename` on Mac or `sha256sum filename` on Linux. The Windows installer has no publisher signature. The Mac package lacks Developer ID signing and notarization. The OS may block installation. Keep security checks enabled and stop if the source or checksum is wrong.

## Sign in for the first time

1. Open **Sign in to Code2Api** at the lower left or **Sign in** beside the composer. Check the service domain `api.kelelega.top` and enter your username and password. Enter your authenticator code if prompted. You can also [register](https://api.kelelega.top/sign-up).
2. Choose **Sign in and set up**. The app connects to your member group and loads its models directly. No local proxy or manual API key entry is required. You can start chatting as soon as the window closes. Your sign-in and settings persist across launches.
3. Choose a workspace and try “Read this project and explain how to start it and run the tests.” The app starts with read-only permissions. Grant workspace writes as needed and keep approvals for commands and sensitive actions.

First setup prefers an authorized `gpt-6.3-astra` with Max effort. If unavailable, review the group, multiplier, model or effort before continuing. Subsequent sign-ins restore your saved default when available.

Member requests follow the same routing rules as ordinary requests in the selected group. The gateway tries the group’s accounts first. If none are available, it can use a backup API enabled for that group and model. The client never switches to another group on its own. If a channel would change your chosen group, model or reasoning effort, the gateway stops the request before forwarding it. Check the multiplier before switching groups.

Upgrading a profile that used a local proxy pauses its manual providers. Signing in also pauses manual providers. Their encrypted configuration stays on this device. After signing out, choose **Re-enable paused providers** to use them again. Expired logins, low credit and catalog errors never reactivate those providers.

Connect and switch groups with your current login. Requests use the selected group’s rates and appear as **DSH client** in request history. [My keys](https://api.kelelega.top/hub?view=keys) stays unchanged. To review the multiplier, balance and [pricing](https://api.kelelega.top/hub?view=models) first, clear the automatic setup checkbox before signing in and choose the group and model yourself.

If a network issue interrupts setup after sign-in, choose **Set up automatically** in the account panel to retry. Check your balance and account permissions if credit or chat groups are unavailable.

If an older version cached an incompatible model list, the app checks the saved group on startup. If the check fails, open the account panel and choose **Refresh saved group**. Review any missing model or effort before choosing a replacement.

## Accounts and usage

Choose **Open hub** at the lower left or in the account panel header to open the [Code2Api hub](https://api.kelelega.top/hub) in a separate window. When the sidebar is collapsed, use the globe above Settings. Sign in separately on the site. The app does not pass your password or API key to the window. Choosing the link again focuses the open window. After closing it, sign in again on your next visit.

Select your account at the lower left to see the balance, daily requests, spend, tokens and limits returned by the service. **Refresh** queries member data again. The app shows raw quota for other units. The service records determine billing. A green indicator means that model discovery succeeded during this run. Inference still depends on available quota.

- **Change default group** connects another group for your account. Pick a model the first time you use a group or if its previous default is unavailable.
- **Providers and default model** sets the model for new sessions. To switch in the current conversation, select the model name by the composer and choose **Model**. That choice stays in this conversation. Review whether the new service should receive the existing context before switching providers.
- **Sign out / switch** clears the local member session and associated providers, then requests session revocation. Sign in again after expiry. Manually choose an available model for conversations whose provider was removed.
- **Reset** clears custom providers, member login and group model preferences. Workspaces, conversations and other native settings remain. Keys created by older versions with the `Harness-` prefix stay valid. In **My keys**, select **Show older DSH keys** to manage the ones the hub recognizes. Disable one in the hub only after upgrading all devices and checking that no other app uses it.

## Switch models in a conversation

Use Group, Model and Effort above the composer to change the active conversation. Choose **Connect another group…** to review its multiplier and add a member group, then switch from the composer. Groups distinguish connected providers and model ID prefixes. Confirm the destination when switching groups or losing the current effort. The draft is preserved. Change new chats separately in **Providers and default model**.

The account panel shows the latest tool-enabled GPT request for this run, including the requested group, model, effort and gateway confirmation. Requests without tools, including title generation, leave this record unchanged. It stays in memory and clears on restart.

For supported member models, the app requests reuse of compatible encrypted reasoning from earlier turns. The panel separately reports whether the gateway allows reuse, uses only the current turn, removed earlier reasoning, or left the setting unconfirmed. A model or account change or an edit to earlier messages can prevent reuse even when the requested model and effort match.

GPT Responses requests the highest selectable effort by default, up to max. Higher levels may increase latency and cost. Member GPT and GPT Responses routes under codex/, auto/ and newapi-28-codex/ require the final response to confirm the full model ID and requested effort. Missing or conflicting confirmation stops the attempt. Refresh the provider and check its effort levels and output limit before retrying. The service may already have charged for the attempt. Metadata describes what the gateway reports and cannot establish the identity of its upstream model.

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

You can discuss security, quote commands and review code without triggering a keyword filter. If the provider explicitly declines a request, the desktop app stops that attempt, discards its pending tool calls and leaves the conversation open. You can continue with a different task.

Before running a shell tool, the app checks for a few specific actions, including sending a known credential file to a remote host, batch password attempts and traffic flooding. A block affects only that tool call. For a transfer, select a file with test data and check the destination. Using an SSH key to sign in still follows the usual permissions. Scripts and plugins can perform actions this check cannot see. Keep the sandbox and approval settings appropriate for your workspace.

| Symptom | Action |
| --- | --- |
| Credential storage unavailable | Unlock the Mac login keychain, Windows Credential Manager or Linux keyring. Keep existing encrypted files |
| Sign-in rejected or additional verification needed | Check your account, authenticator code and clock. The app supports member passwords and time-based codes. For web challenges or passkey-only accounts, create a personal key on the site and use a custom provider |
| DSH client authorization unavailable | Ask the site operator to update the gateway. Then choose **Set up automatically** in the account panel. You do not need to create a key |
| Missing models or authentication errors | Check the group, permissions, endpoint and protocol. Reauthenticate or update the key, then test and refresh |
| Rate limiting, timeout or interruption | Let active tasks finish, reduce concurrency and check the network and timeout. Check which tools ran before continuing |
| Startup or installation fails | Quit the old version. Check your architecture, checksum, disk space and directory permissions. If you set a fixed port, check whether it is already in use |

**Quit the app before updating or uninstalling.** Install the matching newer package to update. Uninstall through Installed apps on Windows, move the app to Trash on macOS or run `sudo apt remove code2api-dsh` on Linux. This preserves projects and configuration under your home directory. Use the language switch at the top right of the panel or the general language settings to change languages.
