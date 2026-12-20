# VaultFetch

[简体中文](README.zh-CN.md)

Install and update Obsidian plugins from public or private **GitHub Releases**, using credentials linked through Obsidian SecretStorage.

## Features

- Preview the plugin ID, version, compatibility and release notes before installation.
- Read private release assets through GitHub's authenticated asset API.
- Follow the latest stable release or pin a specific release tag.
- Check one source or all managed sources. Optional startup checks run after 15 seconds.
- Enable startup checks and automatic updates under **Updates**, then opt in for each plugin under **Source options**. Pinned sources are excluded.
- Keep existing plugin settings and enabled state when updating. Existing unmanaged plugins require explicit adoption.
- Stage code, preserve code backups, roll back failed installations, and reconcile interrupted transactions at startup.
- Use English or Simplified Chinese according to Obsidian's language.

## Install VaultFetch

Search for VaultFetch in **Settings → Community plugins → Browse**, install and enable it. Update VaultFetch through Obsidian's community plugin manager. VaultFetch cannot install or update itself.

Requires Obsidian **1.13.0+** for SecretStorage and declarative settings. The implementation avoids Node.js and Electron and uses the vault's configured directory. Desktop and mobile compatibility still depends on Obsidian exposing the required plugin lifecycle methods; VaultFetch checks them before writing plugin code.

## Use a private repository

1. Click **Create GitHub token** in VaultFetch settings. The link requests 365 days and read-only Contents access. Choose **Only select repositories**, select the plugin repositories and generate the token. Skip this step if you already have a suitable credential.
2. In VaultFetch settings, link the credential using Obsidian's secret selector. Optionally override it for an individual source.
3. Choose a plugin in **Plugin manager** or filter by name, author or repository. Results show accessible repositories with a compatible stable release. Use **Load more** for the next batch. The key icon selects a separate credential for a new plugin.
4. Select a plugin to see its version and release notes. The default follows the latest stable release. Selecting a specific version pins it and disables automatic updates. Tags must match the manifest version, optionally with a `v` prefix.
5. Verify the repository and version before installing. **Replace code and manage** downloads the release again and preserves settings and enabled state. Only install plugins you trust.

Without a token, enter keywords and choose **Search public repositories on GitHub**. You can also paste a GitHub URL or `owner/repository` and choose **Open repository** to select a release, including pre-release-only repositories.

Updates preserve the target plugin's `data.json` and other non-code files. Automatic updates never silently reinstall a missing plugin or switch a managed plugin to a different ID. **Stop managing** removes only VaultFetch's source record; it does not uninstall the plugin.

## Manage installed plugins

Use the switch on a plugin row to enable or disable it. Expand the row for settings and reinstallation. **Stop managing** keeps all plugin files. **Uninstall** asks for confirmation before Obsidian deletes the whole plugin folder, including settings and local files stored there.

On this device you can collapse managed private plugins in **Community plugins**. This is off by default. When enabled, VaultFetch checks repository visibility via the GitHub API when loading managed sources. Unverified repositories stay visible. Use the group button to reveal the plugins. Obsidian still counts all installed plugins. Stopping management or disabling VaultFetch restores the rows. If Obsidian changes the installed list layout, grouping may be unavailable.

## Publisher requirements

Each target release must provide:

- `manifest.json`: valid plugin ID, name, version, minimum Obsidian version, description and author.
- `main.js`: the compiled plugin entry point.
- `styles.css`: optional.

Additional repository files and runtime modules are not installed. Bundle dependencies into `main.js` or use another distribution method if the target needs extra files. Draft releases are rejected; a prerelease may be selected by its explicit tag.

Asset limits: manifest **64 KiB**, JavaScript **20 MiB**, CSS **2 MiB**. Download sizes and available GitHub SHA-256 digests are checked before installation. A digest validates the downloaded asset against GitHub metadata; it does not establish trust in its publisher.

## Privacy and recovery

- Opening the settings page with a linked credential fetches repository names, releases and manifests from `api.github.com`. Filtering is local. Choosing public search sends the query to GitHub. Installation downloads release assets. Obsidian's networking stack handles GitHub's download redirects. Repository links open only when clicked.
- Credentials are read from Obsidian SecretStorage and attached to GitHub API requests. `data.json` stores secret names, source identities and preferences, not token values. VaultFetch does not synchronize secrets or claim they are portable between devices.
- There is no telemetry, account service, vault-note upload or runtime dependency download.
- Installing or updating a plugin executes that publisher's code. Choose sources you trust.
- Transactions live under VaultFetch's own plugin folder in `transactions/`. Only `manifest.json`, `main.js` and `styles.css` are backed up and replaced. Unrecoverable or externally changed transactions are retained rather than overwritten.
- Rollback cannot undo data migrations or other changes made by the installed plugin itself. Keep vault backups independently.
- Avoid simultaneous updates of the same plugin using multiple managers. The lifecycle bridge uses capability-checked internal Obsidian APIs because no public plugin-management API exists.

## Development and releases

```sh
npm ci --ignore-scripts
npm run check
npm run build
```

Node.js 22+ is used only for development. Runtime dependencies are bundled into the release entry point; license notices are embedded in the build.

A release tag must exactly match `manifest.json`, for example `0.1.0` (not `v0.1.0`). The release workflow builds from the tagged source and uploads `main.js`, `manifest.json` and `styles.css` separately.

See [the release workflow](AGENTS.md) for installation and release checks.

## License

MIT. Bundled dependency notices are included in `main.js`.
