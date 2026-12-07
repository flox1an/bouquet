### Building and running your application

When you're ready, start your application by running:
`docker compose up --build`.

Your application will be available at http://localhost:3000.

The image uses Node 24 and `npm ci`. The lockfile metadata for optional and peer
dependencies depends on the npm version and platform that wrote it — a local
`npm install` on macOS drops the optional peer `@capacitor/core` (via
`nostr-signer-capacitor-plugin`) and bundled `@emnapi/*` entries, which makes
`npm ci` fail on Linux. The build therefore re-derives that metadata with
`npm install --package-lock-only` before `npm ci`, so any lockfile your local
npm produced builds; resolved versions still come from the lockfile.
To refresh it on the build platform yourself:
`docker run --rm -v "$PWD:/app" -w /app node:24-alpine npm install --package-lock-only --ignore-scripts`.

### Deployment with Forgejo and Coolify

There are two independent workflows:

- `.github/workflows/docker-publish.yml` builds and publishes to
  `ghcr.io/flox1an/bouquet`. It does **not** trigger a Coolify deployment.
- `.forgejo/workflows/deploy.yml` builds on `main`, publishes the commit SHA and
  `latest` tags to the Forgejo registry, then queues a Coolify deployment.

Enable **Actions** in the Forgejo repository's **Settings → Units → Overview**.
This also applies to a pull mirror: having the workflow in Git does not enable
Actions. Mirror updates depend on the configured sync interval; use
**Synchronize Now** to fetch changes immediately.

In **Settings → Actions → Secrets / Variables**, configure the following.
Existing owner-level settings can also supply these values.

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `REGISTRY_TOKEN` | Forgejo access token with `write:package`, owned by an account allowed to publish packages for the repository owner. |
| Secret | `COOLIFY_DEPLOY_TOKEN` | Coolify API token with deployment permission for the application's team. |
| Variable | `COOLIFY_TAILNET_HOST` | Coolify's Tailnet hostname, without a scheme, port, or path. The workflow uses HTTP port 8000 inside the Tailnet. |

Never commit tokens. The application UUID is already set as `COOLIFY_UUID` in the
workflow; verify it identifies the intended Bouquet application in Coolify.

The repository needs an available runner labelled `ubuntu-latest`, with Bash,
Git, Node.js (for checkout), Docker CLI/daemon access, and curl. Its job environment
must resolve and reach both the Forgejo registry and Coolify's Tailnet hostname.
Runner registration alone does not grant Docker or Tailnet access.

In Coolify, configure the application to use the Forgejo image
`<forgejo-registry>/flox/bouquet:latest`, not the independent GHCR image or a Git
build. Authenticate the deployment server to the private Forgejo registry with a
package-read token. Pushing from CI does not authenticate Coolify's server.
An old pinned tag can redeploy successfully while still serving an old version.
Verify the image name and tag in Coolify, not just the deployment's success status.

After syncing the workflow, run **Actions → deploy → Run workflow** on `main`.
The configuration step reports missing values before building. A successful
Coolify API request only queues the deployment: check its final status in Coolify
and smoke-test the live site before announcing a release.

References: [Forgejo Actions setup](https://forgejo.org/docs/latest/user/actions/quick-start/),
[Coolify registry authentication](https://coolify.io/docs/applications/builds/docker-registries),
and [Coolify deploy webhooks](https://coolify.io/docs/core/automation/deploy-webhooks).

### References
* [Docker's Node.js guide](https://docs.docker.com/language/nodejs/)