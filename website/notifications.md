# Discord reply notifications

Readers sign in with Discord, open the notification bell, choose **Subscribe**,
enable **Discord DM**, and save. Preferences belong to the signed-in account and
are off by default. Existing browser-only preferences do not subscribe anyone.
Replies to your own comments, top-level comments, deleted comments, imported
legacy replies, and comments owned by GitHub accounts do not send DMs. A nested
reply notifies the immediate parent's author.

DMs contain the author's display name, up to 240 characters of the reply, and a
link to the chapter's comments. **Manage → Send test DM** sends a test only to the
signed-in account and is limited to once per minute. **Unsubscribe**, or turning
off Discord DM and saving, stops future deliveries.

## Local setup

Run commands from `website/`. Keep the test application's credentials in
`website/.dev.vars`, beside `wrangler.toml`. See [.env.example](.env.example) for
the variable names. `DISCORD_BOT_TOKEN` is the bot token; it is different from the
OAuth client secret. Keep a stable, nonempty `SESSION_SECRET`.

Register this redirect with the test OAuth application:

```text
http://localhost:8789/api/auth/discord/callback
```

Apply the additive preferences migration to the existing local database, build,
and serve the site using the Wrangler version tested for this project:

```sh
npx wrangler@4.177.0 d1 execute ireum-comments --local --file functions/migrations/0005_notification_preferences.sql
npm run build
npx wrangler@4.177.0 pages dev build --port 8789
```

Restart Wrangler whenever `.dev.vars` changes. The reader must share a Discord
server with the bot and permit DMs from server members. A gateway connection and
privileged message-content intent are not required for these REST requests.

## Verification

```sh
npm run test:notifications
npm run check
node scripts/verify-build.mjs
```

The tests use an isolated in-memory SQLite database and mocked Discord requests;
they never send real messages. They cover consent, account isolation, nested
replies, failure handling, rate limits, and test-message restrictions. Node 24
is supported.

For a real delivery test, opt in and use **Send test DM**. Then post a comment and
reply to it from a second account. Confirm that the first account receives one
DM and an in-site notification; a self-reply should send neither. Turn off the
subscription and confirm that a new reply only creates an in-site notification.

## Production setup

The existing **Deploy to Cloudflare Pages** GitHub Actions workflow handles
production setup before deploying. It reuses the `DISCORD_BOT_TOKEN` repository
secret already used by **Sync Discord Announcements**, together with the existing
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` deployment secrets. A local
Cloudflare login and a new bot are not needed.

The workflow tests the notification code, builds and verifies the site,
validates the existing bot token without sending a message, applies the additive
`0005_notification_preferences.sql` migration to production D1, and installs the
bot token as a Pages runtime secret using stdin. It then deploys the site.
Local `.dev.vars` credentials are not read or uploaded. The existing production
OAuth application and callback URL continue to handle login.

Run this workflow from the repository containing those three secrets. Its
Cloudflare API token needs **Cloudflare Pages: Edit** and **D1: Edit** access to
the account hosting `ireum`. If D1 access is missing, setup stops before the
website is deployed; update the existing API token's permissions and rerun.
Production subscriptions are off by default, even for readers who opted in on
localhost. Sign in on the live site, subscribe there, and use **Send test DM**.

Delivery runs in `waitUntil` after a reply is saved. Each Discord request has a
five-second timeout. A short HTTP 429 delay is honored once; longer rate limits,
network failures, or blocked DMs leave the in-site notification available. There
is no durable retry queue or replay of old notifications. A comment remains
posted even if its DM fails. Bot errors are logged without credentials or
message text. Mentions are disabled, and a reply ID nonce prevents duplicate
messages during short retries.

Discord API references: [Create DM](https://docs.discord.com/developers/resources/user#create-dm),
[Create Message](https://docs.discord.com/developers/resources/message#create-message),
and [rate limits](https://docs.discord.com/developers/topics/rate-limits).
