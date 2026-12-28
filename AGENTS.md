# Strugo

Strugo tracks QRIS expenses and remaining monthly budgets for Indonesian students.
Users sign in with Google.

- `app/` holds the React Native and Expo app for Android first, then iPhone.
- `server/` holds the Python FastAPI service with SQLite first and PostgreSQL when online.

Read receipt images on the phone. Never send images to the server.
Extract the amount, merchant and date, then discard the receipt text. Never log it.
Keep real receipts and `.env` out of Git. Use fake data only in examples and tests.

App checks live in `app/`: run `npm run lint`, `npm run typecheck`, and `npm test` inside `app/`. Server checks live in `server/`: run `uv run pytest` inside `server/`.

DESIGN.md is private and not in Git. If you have it, or your task includes parts of it, follow it for any UI work. Checkers compare screens against it.
