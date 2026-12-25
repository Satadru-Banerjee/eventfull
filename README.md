# EventFull

A web app for ISB club organisers to run intra-college events: reliable RSVPs with a waitlist, timely updates, QR check-in, and an Event Passport (emoji stamps and points per event). Sign-in is by email link, limited to @isb.edu addresses.

- **Frontend:** React 18 + Vite, hosted on Vercel
- **Backend:** Supabase (Postgres, Auth, an edge function, scheduled jobs)

## Repository layout

| Path | What it holds |
|---|---|
| `supabase/migrations/` | Database schema, in the order applied to the live project |
| `supabase/functions/test-login/` | Sign-in for the shared demo accounts |
| `vercel.json`, `vite.config.js` | Hosting and build settings |
| `src/`, `index.html`, `package.json` | App source (React) |

## Running locally

`npm install`, then `npm run dev`. `npm run build` makes the production build.

## Demo sign-in secret

The `test-login` function reads its code from a Supabase secret called `DEMO_LOGIN_CODE`. Set it in Supabase under Edge Functions → Secrets before deploying this version of the function. Without it, demo sign-in is switched off.

## Versions

Each release gets a branch named `release/vX.Y` pointing at its commit; `main` is always the latest. See `CHANGELOG.md`.
