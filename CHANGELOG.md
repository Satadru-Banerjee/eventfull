# Changelog

## v0.3, 22 Nov 2026 (live)
App source added on 25 Dec 2026, checked file by file against the live Vercel deployment.
- RSVPs with waitlist, spot offers and confirm prompts; unconfirmed spots released 2 hours before the start.
- Organiser view: event updates, reminders, manual and QR check-in, cancel event.
- Event Passport with emoji stamps, points and a campus leaderboard.
- Admin analytics page (logins, events, RSVPs by user; CSV export).
- Sign-in by emailed code, @isb.edu only. The demo sign-in code now lives in the `DEMO_LOGIN_CODE` secret instead of the code.

## Earlier versions on Vercel (source not in this repo)
- **v0.2**, 22 Nov 2026: QR check-in added (`Qr.jsx`, plus `qrcode` and `jsqr` packages).
- **v0.1**, 13 Nov 2026: first version still saved on Vercel. Email-link sign-in, events and RSVPs, admin analytics page.

## Database migrations
- 12 Nov 2026: `eventfull_core`, `auth_analytics_cron`, `roles`
- 22 Nov 2026: `qr_checkin`
