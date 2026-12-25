# Changelog

## Unreleased: repository set up (25 Dec 2026)
- Added the four database migrations recovered from the live Supabase project.
- Added hosting and build config.
- Demo sign-in code moved out of the code into the `DEMO_LOGIN_CODE` secret.
- App source still to be added: the copies on Vercel come back incomplete.

## Deployed versions recorded on Vercel (source to be added)
- **v0.3**, 22 Nov 2026 (live): further changes to the main app and styling.
- **v0.2**, 22 Nov 2026: QR check-in added (`Qr.jsx`, plus `qrcode` and `jsqr` packages).
- **v0.1**, 13 Nov 2026: first version still saved on Vercel. Email-link sign-in, events and RSVPs, admin analytics page.

## Database migrations
- 12 Nov 2026: `eventfull_core`, `auth_analytics_cron`, `roles`
- 22 Nov 2026: `qr_checkin`
