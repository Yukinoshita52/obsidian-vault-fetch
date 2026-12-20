# VaultFetch release workflow

1. Branch from the latest remote default branch. Keep manifest.json, package.json, package-lock.json and versions.json consistent. Run npm ci --ignore-scripts, npm run check and npm run build. Use an isolated test vault for local builds. Never copy them into a daily vault.
2. Merge the tested changes into the remote default branch. Fetch again, check its tip, the plugin ID and version, and tag that exact commit with the manifest version. Verify the GitHub workflow, release assets, their digests, and the version available in the Obsidian community directory.
3. Update VaultFetch through Obsidian's community plugin manager. Use VaultFetch to install private plugins from GitHub Releases. Test remote installation even for previously sideloaded versions. Preserve settings and enabled state. Validate the loaded version and core features before updating other devices. Report pending installation checks separately.
