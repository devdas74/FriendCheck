# FriendCheck — Google Drive OAuth setup

**Status:** OAuth/Drive hardening is implemented on Development at 131c7c88d95f39d31051cc8b01a98a4300db7677. Focused tests are included in Backend Verification, but exact-head Backend/UI verification and a real Google Drive round trip are pending. Creating the Google Cloud client, setting secrets, and connecting a real account are separate operational steps.

## Architecture

FriendCheck uses Google Identity Services' authorization-code model with popup UX. The browser requests a one-time code after an explicit user action and sends it to POST /api/google/oauth-code with the X-Requested-With: XmlHttpRequest header. The same-origin Pages Function checks the exact request origin and header, applies a D1-backed rate limit, and exchanges the code with Google using a server-only client secret.

The endpoint returns only the short-lived access token and expiry to the browser. Any refresh token returned by Google is discarded. The browser keeps the access token in memory and calls Google Drive directly. No Google access token, refresh token, backup plaintext, or Drive file is stored by the FriendCheck OAuth endpoint.

Google's popup code model uses the calling page's origin as the redirect_uri during token exchange. It is not the /api/google/oauth-code endpoint URL. See Google's [code model guide](https://developers.google.com/identity/oauth2/web/guides/use-code-model) and [client ID setup](https://developers.google.com/identity/oauth2/web/guides/get-google-api-clientid).

## Google Cloud project

1. Select or create the Google Cloud project that will own FriendCheck's OAuth client.
2. Enable **Google Drive API**.
3. Configure the OAuth audience as **External** for ordinary Google accounts. Initially keep the app in **Testing** and add only the account used for the controlled test as a test user.
4. Configure the app name as **FriendCheck**, add a support email, and use the public homepage and privacy policy:
   - Homepage: https://friendcheck.devdas74.com/
   - Privacy policy: https://friendcheck.devdas74.com/privacy/
5. Add only the required Google Drive scope: https://www.googleapis.com/auth/drive.file.
6. Create an OAuth 2.0 client with application type **Web application**.

Do not request full Drive access. Do not add wildcard origins or shared pages.dev preview hosts.

## Web OAuth client origins and redirect URIs

For popup UX, Google defaults redirect_uri to the origin of the page that called initCodeClient. The Worker uses the validated same-origin request Origin as redirect_uri during code exchange. Register the exact origins used by the environment being tested.

**Local development client entries:**

- Authorized JavaScript origin: http://localhost
- Authorized JavaScript origin: http://localhost:3000
- Authorized redirect URI: http://localhost:3000

**Canonical site entries (only when using the owned, verified custom domain):**

- Authorized JavaScript origin: https://friendcheck.devdas74.com
- Authorized redirect URI: https://friendcheck.devdas74.com

For the popup code model, the redirect URI is the calling page's origin, without a path. Do not enter /api/google/oauth-code as the redirect URI. Google requires redirect URIs to be registered when authorization codes are exchanged at a backend endpoint.

The OAuth endpoint deliberately rejects Preview when the actual Pages preview origin does not match its configured SITE_ORIGIN. This avoids silently authorizing arbitrary preview hostnames.

## Values and where they belong

The client ID is public configuration. The client secret is confidential.

| Name                       | Where it belongs                                                                                    | Purpose                                                                   |
| -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| VITE_GOOGLE_CLIENT_ID      | GitHub repository Actions variable                                                                  | Injected into the frontend bundle by the manual Pages deployment workflow |
| GOOGLE_OAUTH_CLIENT_ID     | `[env.production.vars]` in `wrangler.toml` for production; untracked `.env.local` for local testing | Runtime client ID used by the code-exchange endpoint                      |
| GOOGLE_OAUTH_CLIENT_SECRET | Cloudflare Pages/Functions secret                                                                   | Server-only credential used to exchange the one-time code                 |
| SITE_ORIGIN                | Existing Pages environment variable                                                                 | Exact canonical origin accepted by the endpoint                           |

Use the same Web application client ID for the frontend and Worker runtime. Never put GOOGLE_OAUTH_CLIENT_SECRET in a VITE_ variable, GitHub repository variable, source file, or committed .dev.vars file.

For local end-to-end testing, use the FriendCheck local server started by npm run dev (default origin http://localhost:3000); it serves the Pages Function routes as well as the Vite app. Add VITE_GOOGLE_CLIENT_ID, GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET to the untracked .env.local file. The local server loads these values for the frontend and Worker handler. Keep .env.local out of Git. The npm run dev:vite command serves only the frontend and is not sufficient for testing the OAuth exchange endpoint. The default local SITE_ORIGIN is http://localhost:3000.

For production, the repository manages non-secret Cloudflare environment variables through `wrangler.toml`: set `GOOGLE_OAUTH_CLIENT_ID` under `[env.production.vars]`. Keep `GOOGLE_OAUTH_CLIENT_SECRET` as an encrypted Cloudflare Pages Production secret. The frontend build still receives `VITE_GOOGLE_CLIENT_ID` from the GitHub Actions repository variable. Keep the same Web application client ID in both public client-ID locations. Do not put the client secret in either location.

## Domain and public policy prerequisites

The privacy-policy route and footer link are committed to Development but are not yet live on the canonical production hostname. Google Auth Platform branding requires public homepage and privacy-policy URLs. Do not enter localhost as the public privacy-policy URL or claim the Development page is publicly accessible before an approved deployment. The canonical site entries above are intended only after the domain is publicly serving the page.

Verify ownership of the root domain devdas74.com in Google Search Console before using it as an authorized domain in Google Auth Platform. Verification of a subdomain property alone does not automatically establish ownership of its parent domain. Add no domain or hostname that you do not control.

## Browser security requirements

The deployed static _headers file and dynamic Worker HTML policy must both include Google's Identity Services requirements:

- script-src: https://accounts.google.com/gsi/client
- frame-src: https://accounts.google.com/gsi/
- connect-src: https://accounts.google.com/gsi/
- Cross-Origin-Opener-Policy: same-origin-allow-popups for popup communication

The build output verifier checks these directives and the public privacy-policy asset/link.

## Privacy and token handling

The drive.file scope allows FriendCheck to create/access its app-created backup folder and backup file, and files explicitly opened with FriendCheck. The backup is encrypted in the browser before it is uploaded. FriendCheck's production server does not fetch the Drive backup contents.

The code exchange endpoint:

- accepts only same-origin popup requests with the exact X-Requested-With header;
- rejects mismatched origins and unsupported content types;
- limits request size and rate-limits exchanges;
- sends the authorization code and client secret to Google's token endpoint server-to-server;
- returns only access_token, expires_in, and token_type;
- discards any refresh_token and does not log authorization codes or tokens.

Users must explicitly authorize each backup, synchronization or restore operation. The access token is held in browser memory only.

## Verification still required

Passing source tests and GitHub workflows does not prove Google Cloud configuration or a real Drive round trip. After the source changes pass:

1. Configure a dedicated test OAuth client and a test user.
2. Run FriendCheck locally against local D1 and authorize that test Google account.
3. Create the first encrypted backup.
4. Download it and verify decryption with the backup recovery code.
5. Change data, run Sync with Drive, and confirm actual stored media read-back.
6. Test stale-version rejection and restore into a separate test Creator Space.
7. Revoke the test app's Google access and verify a subsequent authorization is requested.

No production OAuth setup, deployment, or production D1 operation is implied by this guide.
