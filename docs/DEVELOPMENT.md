# Development setup

## Quick start on your computer

See the [README](../README.md#getting-started). In short: `docker compose up -d mongo`, copy `.env.example` to
`.env`, `npm install`, `npm run dev`.

If something fails, run `npm run doctor` first: it checks the Node version, `.env`, MongoDB and the API and web ports, and tells you how to fix each problem.

## Shared components

Before you build a menu, modal, avatar or loading placeholder for the web app, look in the [component catalogue](COMPONENTS.md). It lists the shared components in `apps/web/src/components`, their props and where they are used.

## Dev container / GitHub Codespaces

`.devcontainer/` gives every contributor the same Node 22 + MongoDB setup with the editor extensions already
installed.

- **VS Code on your computer:** install the *Dev Containers* extension, open the folder and choose
  *Reopen in Container*.
- **GitHub Codespaces:** on the repository page choose **Code → Codespaces → Create codespace on main**.

After it starts, run `npm run dev`. The web app is on port 5173 and the API on 4000.

Known limit: in a Codespace opened **in the browser**, the web app is served from an `app.github.dev` address, while
the API address and the allowed origin default to `localhost`. Open the Codespace from VS Code on your computer (it
forwards the ports to your own `localhost`), or set `VITE_API_URL` and `CLIENT_ORIGIN` to the forwarded addresses.

## Browser (end-to-end) tests

Playwright drives a real browser against a real API and a separate `commune_e2e` database.

```bash
docker compose up -d mongo      # the tests need MongoDB
npx playwright install chromium # once
npm run e2e                     # or: npx playwright test
npx playwright test --ui        # watch it step by step
```

The tests live in `e2e/`. Keep them few and stable: one test that proves a visitor can join, post, sign out and sign
back in catches more breakage than twenty small ones. In CI they run in the **E2E** workflow and attach a report
(screenshots and a trace) when something fails.

## Troubleshooting

### MongoDB is not running, or `MONGODB_URI` is wrong

If the API cannot connect to the database (for example `MongooseServerSelectionError` or `ECONNREFUSED 127.0.0.1:27017`):

- Start the local database with `docker compose up -d mongo` (see `docker-compose.yml`).
- Check that it answers: `docker compose exec mongo mongosh --eval "db.runCommand({ ping: 1 })"`.
- Check `apps/api/.env`: the default from `.env.example` is `MONGODB_URI=mongodb://localhost:27017/commune`. Do not wrap the value in quotes and do not leave trailing spaces.
- Restart `npm run dev` after changing `.env`.

### Missing `.env`

- Copy the example file: `cp .env.example apps/api/.env`, then fill in the values you need. Without it the API starts with missing configuration.
- Never commit `.env`; it holds secrets.

### A port is already in use

If you see `EADDRINUSE` for port 4000 (API) or 5173 (web):

- On macOS/Linux, find the process with `lsof -i :4000` (or `:5173`) and stop it with `kill <PID>`.
- On Windows PowerShell, find it with `Get-Process -Id (Get-NetTCPConnection -LocalPort 4000).OwningProcess` and stop it with `Stop-Process -Id <PID>`.
- Or change `PORT` in `apps/api/.env` and restart.

### Windows / PowerShell differences

- Run the commands in PowerShell, not `cmd`. `cp` works in PowerShell as an alias for `Copy-Item`.
- To set an environment variable for one command, PowerShell uses `$env:PORT=4001; npm run dev`, while macOS/Linux use `PORT=4001 npm run dev`.
- Keep line endings as LF. On Windows, `git config --global core.autocrlf true` avoids line-ending noise in diffs.
- Use `docker compose` (v2), not the older `docker-compose`.

### Wrong Node version

- This project needs Node 22 (see `.nvmrc`). Check with `node --version`.
- With nvm, run `nvm install` then `nvm use`. With nvm-windows, run `nvm install 22` then `nvm use 22`.
- After switching to another Node major version, run `npm install` again.
