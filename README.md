# Vault Secrets for Orca

Secret management for [Orca IDE](https://orca.dev): keep credentials out of files, chats, and git — an encrypted vault, private 24-hour hand-offs to agents, and opt-in env injection into agent launches.

## Features

- **Protected storage** — vault in Orca's encrypted secrets store (`secrets:own`), protected by the OS keyring (`secrets.protection` reports `os-keyring` or `unavailable`)
- **Stored value or secret reference** — each secret picks **Stored value** or **Secret reference** (`${env:NAME}`, resolved from the worker's environment) with a **Verify reference** button
- **References resolve on demand** — resolved in the worker; values are cached in worker memory only (5 min), never written to disk
- **Hand off** — writes the value to a private `0600` file (24 h TTL) and gives you a message to paste to the agent — the value never enters chat
- **Shell commands read the secret from a private file** — `cat <path>` from the agent's terminal, file expires in 24 hours
- **Inject into agent launches** — the `agent.launch.before` hook adds selected secrets to the agent process env — never in a file, a transcript, or a launch command

## Requirements

- Orca **>= 1.4.248**

## Install

### Development folder (local)

```sh
orca-ide plugin dev load ~/Documents/vault-secrets
```

The first load needs approval (it is a full-access plugin). The command prints the
`--approve <fingerprint>` line to re-run, or approve it under
**Settings → Plugins → Development folders…**.

### Git URL (after you publish it)

**Settings → Plugins → Install plugin → Git URL**, or:

```sh
orca-ide plugin install you/your-repo
```

## Use

1. Open the **Secrets** panel in the right sidebar (database icon).
2. **New secret**: give it an env-var-style key (`GITHUB_TOKEN`), pick a source:
   - **Stored value** — pasted once, stored in Orca's encrypted store.
   - **Secret reference** — `${env:NAME}` (verified with the button); the real value stays in your shell environment.
3. Choose a scope (all workspaces or the current one) and whether to **inject** it into agent launches.
4. Per secret:
   - **Reveal / Copy** — plaintext only on demand, masked otherwise.
   - **Hand off** — private file + a ready-made message for the agent (24 h expiry); delete the file from the result card or the hand-offs list whenever the agent no longer needs it.
   - **Edit / Delete**.

Commands in the palette:

- `Secrets: Show vault status` — count, injections, hand-offs, keyring status (also bound to the status-bar item).
- `Secrets: Clean up expired hand-offs` — removes expired files early.

Settings (under the plugin in Orca Settings):

- **Inject new secrets into agent launches** — default for the checkbox on new secrets.

## Security model

- **Stored values** live in Orca's plugin secrets store (`secrets:own`), encrypted at rest by the OS keyring. If `secrets.protection` reports `unavailable` (no OS key store, or Linux `basic_text`), `secrets.set` fails and the panel says so — nothing is silently stored in plaintext.
- **References are not secrets**: the `${env:NAME}` locator sits in the plugin's private JSON store; the value is read only when needed.
- **Hand-off files** are `0600` inside a `0700` directory under `ORCA_USER_DATA_PATH/vault-secrets-handoffs` (falling back to the temp dir), expire after 24 hours, and are swept on worker start, on each new hand-off, and by the cleanup command.
- **Env injection** happens only in the `agent.launch.before` hook, only for secrets marked *inject*, only for keys not already in the launch env, and within a 1.5 s budget (slow references are skipped rather than delaying the launch). Injected values are never logged, written, or echoed.
- **This is a `trusted-worker` (full-access) plugin**: its worker runs as you and can read your filesystem, like any full-access plugin. Review the code before installing, and only install it from a source you trust.
- Values revealed in the panel stay in the panel's memory for that session only; nothing is persisted unencrypted by this plugin.

## Development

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
```

Layout:

```
vault-secrets/
├── orca-plugin.json   # manifest v2 (trusted-worker)
├── worker/main.mjs    # vault, resolution, hand-offs, commands, hook
├── panel/index.html   # vault UI (sandboxed frame, window.orca)
├── README.md
└── LICENSE
```

## License

MIT
