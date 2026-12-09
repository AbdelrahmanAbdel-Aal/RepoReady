# RepoReady Security Model

GitHub repositories are **untrusted third-party input**. RepoReady is architected around defense-in-depth:

1. **Zero Silent Execution**: Browser extensions cannot and do not silently run PowerShell, install software, or modify system settings. Local scripts run only when the user explicitly extracts the ZIP and double-clicks them.
2. **Explicit User Approval**: Generated `install.ps1`, `configure.ps1`, and `verify.ps1` scripts list proposed actions and prompt `Y/N` before invoking WinGet, npm, or project commands.
3. **Command Safety Filtering**: `src/core/security-validator.ts` rejects unsafe patterns such as `curl | bash`, `irm | iex`, `Invoke-Expression`, Base64-encoded PowerShell, destructive filesystem commands, and any attempt to weaken Windows Defender.
4. **Zip Slip & Path Traversal Protection**: Every entry from a downloaded GitHub repository ZIP is normalized and validated through `sanitizeZipEntryPath()` (blocking `..`, drive letters, null bytes, and Windows reserved device names like `CON`, `NUL`, `AUX`).
5. **Trusted HTTPS Allowlist**: Software downloads and official download pages are restricted to verified official domains in `TRUSTED_DOWNLOAD_HOSTS`.
6. **Minimum Permissions**: Manifest V3 requests only `sidePanel`, `downloads`, `storage`, `activeTab`, and GitHub host permissions. Optional GitHub PATs are stored only in local browser storage and never sent anywhere except `api.github.com` / `raw.githubusercontent.com`.
