import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// This runs in the existing deployment workflow. Reuse its credentials and the
// same bot token as Sync Discord Announcements; never read local .dev.vars.
const token = process.env.DISCORD_BOT_TOKEN?.trim();
for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'DISCORD_BOT_TOKEN']) {
  if (!process.env[name]?.trim()) {
    throw new Error(`Missing GitHub Actions secret: ${name}. Configure it in the repository running the deployment.`);
  }
}

// Check the existing token before touching production. Do not print API bodies
// or credentials, and do not send a Discord message during deployment.
const bot = await fetch('https://discord.com/api/v10/users/@me', {
  headers: { Authorization: `Bot ${token}` },
  signal: AbortSignal.timeout(10_000),
});
if (!bot.ok || (await bot.json()).bot !== true) {
  throw new Error('The existing DISCORD_BOT_TOKEN could not authenticate the main bot. No production configuration was changed.');
}

function wrangler(args, input) {
  // Avoid passing the Discord token to child processes that do not need it.
  const env = { ...process.env };
  delete env.DISCORD_BOT_TOKEN;
  const result = spawnSync('npx', ['--yes', 'wrangler@4.177.0', ...args], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env,
    input,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  if (result.error || result.status !== 0) {
    throw new Error(`Production notification setup failed at "${args.slice(0, 3).join(' ')}". Check the preceding Wrangler error. The website has not been redeployed.`);
  }
}

// The migration only creates the new default-off preferences table. It is safe
// to run again and does not replay notifications or alter existing comments.
wrangler(['d1', 'execute', 'ireum-comments', '--remote', '--file', 'functions/migrations/0005_notification_preferences.sql']);

// Pass the bot token on stdin, never in command arguments, output, or a file.
wrangler(['pages', 'secret', 'put', 'DISCORD_BOT_TOKEN', '--project-name=ireum'], token);
console.log('Main bot token configured for Pages and reply preferences table ready.');
