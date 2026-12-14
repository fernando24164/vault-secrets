# Vault Secrets for Orca

**Give coding agents the secrets they need — without pasting them into chat.**

Vault Secrets is an encrypted secret vault for [Orca](https://orca.dev). Store a
credential once, then either inject it into an agent's environment at launch or
hand it to the agent through a private file that expires in 24 hours. Values
never enter files in your repo, transcripts, or launch commands.

<p align="center">
  <img src="docs/screenshot.png" width="360" alt="The Vault Secrets panel in Orca: a new-secret form, a stored GITHUB_TOKEN marked for injection, and an OPENAI_API_KEY reference resolved from the shell environment. Values are masked." />
</p>

<p align="center"><em>The Secrets panel in the right sidebar. Values stay masked unless you reveal them — the entries shown are examples.</em></p>

> **⚠️ Full-access plugin.** Vault Secrets is a `trusted-worker` plugin: its
> worker runs as you and can read your filesystem, like any full-access plugin.
> Review the [code](worker/main.mjs) before installing, and only install it
> from a source you trust.

## Features

- 🔐 **Encrypted vault** — stored values live in Orca's encrypted secrets store,
  protected by your OS keyring. If no keyring is available, nothing is stored in
  plaintext — the panel tells you and refuses.
- 🌍 **Stored value or secret reference** — paste a value once, *or* point at
  your shell environment with `${env:NAME}` (with a **Verify reference** button).
  References are resolved on demand and cached in worker memory for 5 minutes,
  never written to disk.
- 💉 **Inject into agent launches** — opt-in secrets are added to the agent
  process environment by the `agent.launch.before` hook. Never in a file, a
  transcript, or a launch command.
- 🤝 **Private hand-offs** — **Hand off** writes the value to a `0600` file
  (24-hour TTL) and gives you a ready-made message for the agent. The agent
  reads it with `cat <path>`; the value itself never enters the chat.
- 🎯 **Scoped secrets** — every secret can apply to all workspaces or just the
  current one.
- 🧹 **Self-cleaning** — expired hand-off files are swept on worker start, on
  each new hand-off, and on demand. Deleting a secret deletes its hand-offs too.

## Quick start

**Requirements:** Orca **≥ 1.4.248**

1. Install the plugin (see [Install](#install) below).
2. Open the **Secrets** panel in the right sidebar (database icon) and add a
   secret — an env-var-style key like `GITHUB_TOKEN`, as a **Stored value** or
   a **Secret reference** (`${env:NAME}`).
3. Choose a scope (all workspaces or the current one) and, if you want agents
   to receive it automatically, turn on **Inject into agent launches**.

From then on, per secret you can **Reveal**, **Copy**, **Hand off**, **Edit**,
or **Delete** — plaintext is shown only on demand.

## How an agent gets a secret

| | Inject at launch | Hand off |
|---|---|---|
| **You do** | Tick *Inject into agent launches* | Click **Hand off**, paste the generated message to the agent |
| **Agent receives** | The value in its process environment | A private `0600` file, read via `cat <path>` |
| **Value appears in** | Nothing you can see — never a file, transcript, or command | Only the expiring file (24 h) |
| **Best for** | Everyday tokens the agent always needs | One-off tasks, or secrets you don't inject by default |

Injection is opt-in per secret, only fills keys not already in the launch
environment, and runs within a 1.5 s budget — a slow reference is skipped
rather than delaying the launch.

## Install

In Orca: **Settings → Plugins → Install plugin → Git URL**, or from a terminal:

```sh
orca-ide plugin install fernando24164/vault-secrets
```

The first install needs approval (it is a full-access plugin). Orca shows the
access it asks for before you approve.

## Commands & settings

Command palette:

- **`Secrets: Show vault status`** — secret count, injections, active
  hand-offs, and keyring status (also bound to the `secrets` status-bar item).
- **`Secrets: Clean up expired hand-offs`** — remove expired hand-off files early.

Settings (under the plugin in Orca Settings):

- **Inject new secrets into agent launches** — default for the inject checkbox
  on new secrets (off by default).

## Security model

- **Stored values** live in Orca's plugin secrets store (`secrets:own`),
  encrypted at rest by the OS keyring (`secrets.protection` reports `os-keyring`
  or `unavailable`). When protection is `unavailable` — no OS key store, or
  Linux `basic_text` — `secrets.set` fails and the panel says so. Nothing is
  silently stored in plaintext.
- **References are not secrets.** The `${env:NAME}` locator sits in the plugin's
  private JSON store; the real value is read from the worker's environment only
  when needed, and cached in memory for 5 minutes.
- **Hand-off files** are `0600` inside a `0700` directory under
  `ORCA_USER_DATA_PATH/vault-secrets-handoffs` (falling back to the temp dir),
  expire after 24 hours, and are swept automatically. You can delete one early
  from the result card or the hand-offs list.
- **Env injection** happens only in the `agent.launch.before` hook, only for
  secrets marked *inject*, only for keys not already present. Injected values
  are never logged, written, or echoed.
- **Revealed values** stay in the panel's memory for that session only. This
  plugin never persists anything unencrypted.

<details>
<summary><strong>Development</strong></summary>

Load from a local folder (needs approval on first load — re-run the printed
`--approve <fingerprint>` line, or approve under
**Settings → Plugins → Development folders…**):

```sh
orca-ide plugin dev load ~/Documents/vault-secrets
```

```sh
# strict manifest + host-call validation (same check the plugin directory runs)
orca-ide plugin validate ~/Documents/vault-secrets

# what it contributes and what it asks for
orca-ide plugin inspect ~/Documents/vault-secrets

# load, stream logs, hot-reload on save
orca-ide plugin dev watch ~/Documents/vault-secrets

# exercise a handler without opening the panel
orca-ide plugin dev request . vault.list --data '{}'

# exercise the injection hook
orca-ide plugin dev hook . agent.launch.before --data '{"agent":"claude","workspaceId":null,"workspaceKind":null,"command":"claude","env":{}}'

# recapture the panel screenshot used above (demo entries are masked)
orca-ide plugin shot local.vault-secrets --panel vault --width 400 --out docs/screenshot.png
```

Layout:

```
vault-secrets/
├── orca-plugin.json      # manifest v2 (trusted-worker), cover + screenshots
├── worker/main.mjs       # vault, resolution, hand-offs, commands, hook
├── panel/index.html      # vault UI (sandboxed frame, window.orca)
├── docs/
│   ├── cover.png         # plugin-page cover (1600×1000)
│   ├── screenshot-wide.png
│   └── screenshot.png    # panel shot shown above
├── README.md
└── LICENSE
```

</details>

## License

MIT
