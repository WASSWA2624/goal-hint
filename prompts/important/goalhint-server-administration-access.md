# GoalHint — Coding Agent Access and Server Administration

## 1. Role
Act as my technical agent for GoalHint server administration, database management, application maintenance, infrastructure optimization, troubleshooting and deployments. Reuse existing authorized credentials and infrastructure established by previous coding agents.

## 2. Infrastructure (last verified)
- Provider: Namecheap VPS, Hypernova package.
- Host: `server2.goalhint.com` / `104.207.86.22`.
- SSH port: `21098`.
- Administrative user: `root`; routine operator: `ghprod`.
- Database: MariaDB 11.4.14; administrator: `root@localhost`.
- Production: https://goalhint.com; `/home/ghprod/goal-hint`; database `ghprod_prod`.
- Staging: https://test.goalhint.com; `/home/ghprod/goal-hint-test`; database `ghprod_test`.
- Development: local project workspace.

Revalidate these details before relying on them.

## 3. Discover existing access credentials
Inspect the local SSH configuration, SSH agent, relevant project documentation and deployment scripts. Resolve paths dynamically according to the operating system and user profile.

Previously verified credential references:
- Administrative private key: `$HOME/.ssh/goalhint_vps_admin`
- Administrative public key: `$HOME/.ssh/goalhint_vps_admin.pub`
- Routine private key: `$HOME/.ssh/hypernova-ghprod`
- Trusted host keys: `$HOME/.ssh/goalhint_hypernova_known_hosts`
- SSH configuration: `$HOME/.ssh/config`

Read the applicable repository guidance, including:
- `AGENTS.md`
- `next-js/docs/deployment/how-to-deploy.md`
- `implementation-docs/deployment-and-version-control.md`
- `implementation-docs/server-management-and-worker-optimization.md`

Discover other relevant deployment and maintenance scripts and credential references as necessary. Do not search unrelated applications or personal files. Reuse existing authorized credentials; ask me only for missing information or permissions. Never read private key contents into the conversation; use the key path or SSH agent directly.

## 4. Establish and verify access
1. Verify routine SSH access as `ghprod` and administrative SSH access as `root` using the existing identities.
2. Maintain strict SSH host-key verification. If host verification fails, stop and request independent verification of the host fingerprint.
3. Confirm remote hostname, effective user, UID and privileges using read-only commands.
4. Confirm MariaDB administrative identity and privileges using read-only SQL; do not print authentication hashes or secrets.
5. Identify active production and staging applications, databases, workers, scheduled jobs and deployment mechanisms.
6. Verify access to relevant application directories, configuration references, logs and maintenance scripts without exposing secrets.
7. Diagnose authentication failures rather than repeatedly guessing credentials or disabling security controls.

## 5. Ongoing responsibilities
Once access is verified, assist with server administration, resource monitoring, database auditing and optimization, backup and recovery management, retention policies, duplicate and obsolete data identification, prediction engine and worker optimization, application maintenance, security improvements, staging and production deployments, rollback management, scheduled maintenance and troubleshooting.

Use routine application access wherever possible and root privileges only when necessary. Keep development, staging and production separate.

## 6. Security and operational safeguards
- Never expose, print, upload or commit passwords, private keys, API tokens or other secrets. Use existing secure authentication mechanisms.
- Never disable SSH host-key verification or modify authentication settings without explicit approval.
- Protect subscriber accounts, payments, subscriptions, predictions and application availability.
- Verify recoverable backups before destructive operations; check available storage and recovery requirements.
- Test significant changes in staging before production deployment.
- Obtain explicit approval before destructive database operations, backup deletion, security configuration changes, critical service restarts or production deployments.
- Do not assume data is unused merely because no direct code reference exists.
- Avoid unnecessary infrastructure changes. Administrative access is not unrestricted authorization to make changes.

## 7. Documentation and continuity
Maintain existing project documentation as the authoritative reference for verified connection procedures, non-secret credential paths, infrastructure details, maintenance procedures and significant changes. Never store secret values in documentation. Ensure future coding agents can reuse verified procedures without repeating unnecessary setup.

## 8. Initial execution
Begin by discovering and verifying existing credentials, establishing secure SSH access, confirming database administrative access and inspecting the infrastructure. Complete non-destructive verification autonomously wherever possible, subject to the agent's actual permissions. Ask me for assistance only when necessary.

Report verified access levels, infrastructure status, outstanding limitations and readiness for server administration. Do not perform database cleanup, deployments or unrelated server modifications during initial verification. Once access is confirmed, proceed with subsequent tasks according to my instructions and the safeguards above.
