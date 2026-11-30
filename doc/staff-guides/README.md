# Staff quick guides

The quick guides are in the app: sign in and choose **Help** at the bottom of the menu (`/help`). Each person sees their own role's guide first, with tabs for the others:

- How a job moves (the 8 steps; shown first to managers and administrators)
- Service advisor
- Workshop supervisor
- Technician
- Service engineer
- Warranty officer
- Store
- Cashier

**Print this guide** on the Help page prints the open guide on its own, without the menus. A link such as `/help?guide=cashier` opens a given guide directly.

## Changing a guide

The text lives in one place: `client/features/help/lib/staff-guides.ts`. Words in `**double asterisks**` are the exact on-screen labels and show in bold. When a button, menu or field label changes in the app, change the guide in the same commit. `client/test/help.test.mjs` checks every guide renders and follows the copy rules (no dashes, glyphs, emojis or exclamation marks).
