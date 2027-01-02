<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/strugo-logo-dark.svg">
    <img src="docs/images/strugo-logo-light.svg" width="320" alt="Strugo wordmark beside a winking green receipt">
  </picture>
</p>

<p align="center">
  Share a QRIS receipt with Strugo to record a payment without typing it in.
</p>

<p align="center">
  <a href="#how-it-works">How it works</a> ·
  <a href="#run-from-source">Run from source</a> ·
  <a href="#whats-next">What’s next</a> ·
  <a href="docs/api.md">API guide (in Indonesian)</a>
</p>

<p align="center">
  <a href="https://github.com/dhikrtika/strugo/actions/workflows/app-ci.yml"><img src="https://github.com/dhikrtika/strugo/actions/workflows/app-ci.yml/badge.svg?branch=main" alt="App CI on main"></a>
  <a href="https://github.com/dhikrtika/strugo/actions/workflows/server.yml"><img src="https://github.com/dhikrtika/strugo/actions/workflows/server.yml/badge.svg?branch=main" alt="Server checks on main"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-beranda-dark.png">
    <img src="docs/images/layar-beranda-light.png" width="31%" alt="Home design showing monthly spending cards, recent expenses and a lime receipt-shaped plus button in the center of the bottom bar">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-budget-dark.png">
    <img src="docs/images/layar-budget-light.png" width="31%" alt="Budget design showing Rp715,000 left out of Rp2,000,000 and a lime receipt-shaped plus button in the center of the bottom bar">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/layar-struk-dark.png">
    <img src="docs/images/layar-struk-light.png" width="31%" alt="Saved receipt design showing a Rp24,000 purchase at Kopi Kenangan Kampus, the monthly total and the remaining budget">
  </picture>
</p>

<p align="center"><sub>These are new designs with sample data. The screens shown here haven’t been built yet.</sub></p>

Strugo is an open-source expense tracker for students in Indonesia. You can save QRIS payments straight from your payment app and enter cash purchases by hand. The app is in Indonesian.

Strugo hasn’t been released yet. The Android build hasn’t been tested on a physical phone, and there’s no iPhone build yet.

## Features

Here’s what you can do in the Android app.

- **Sign in with Google** and stay signed in when you reopen Strugo.
- **Share a receipt image** from your payment app or gallery.
- **Add an expense by hand** if you paid in cash or Strugo can’t read the receipt.
- **Check a possible duplicate** before deciding whether to save it again.

The server can already list, edit and delete expenses, save a monthly budget and calculate how much you’ve spent and how much is left. The Android app doesn’t have screens for those features yet.

## How it works

1. Open your QRIS receipt image, tap **Share** and choose **Strugo**.
2. Strugo reads the text on your phone and sends that text to the server. The image stays on your phone.
3. The server looks for the amount, merchant and date. If the receipt is clear, it saves the expense. If the amount, merchant and date match an existing entry, Strugo asks you first.

If Strugo can’t read the amount reliably, it saves nothing and offers a form so you can enter the expense yourself.

## Privacy

- Receipt images stay on your phone. Strugo sends only the text it reads from them to the server.
- Strugo discards the receipt text after extracting the transaction details and never logs it.

## Run from source

To try Strugo before release, run the server and the Android app locally.

**Server** — Install [uv](https://docs.astral.sh/uv/getting-started/installation/), then run the following commands.

```sh
git clone https://github.com/dhikrtika/strugo.git
cd strugo/server
uv sync
cp .env.example .env
uv run alembic upgrade head
uv run fastapi dev main.py --no-proxy-headers
```

Open http://127.0.0.1:8000/health. You should see `{"status":"ok"}`.

**Android app** — Install Node.js 22, JDK 17 and Android Studio with an emulator. Open a new terminal in the `strugo` directory.

```sh
cd app
npm install
cp .env.example .env
npx expo prebuild --platform android --clean
npx expo run:android
```

For Google sign-in, set the same Google web client ID in both `.env` files before starting the server and building the app. Google sign-in, Android sharing and on-device text recognition require a native Android build. Expo Go doesn’t include those modules.

For Google setup and test commands, see the [server guide](server/README.md) and [app guide](app/README.md), both in Indonesian.

## Technology

| Component | Tools |
| --- | --- |
| [Android app](app/) | React Native, Expo, TypeScript and ML Kit for on-device text recognition |
| [Server](server/) | Python, FastAPI, SQLAlchemy, SQLite (default) or PostgreSQL |

The [API guide](docs/api.md) (in Indonesian) describes the data the app and server exchange.

## What’s next

- [Fix issues before building the new screens and testing on a physical Android phone](https://github.com/dhikrtika/strugo/issues/33).
- [View and edit expenses](https://github.com/dhikrtika/strugo/issues/11) and [delete entries](https://github.com/dhikrtika/strugo/issues/16).
- [Set a monthly budget and see your spending and remaining balance](https://github.com/dhikrtika/strugo/issues/13).
- [Use Strugo without signing in and keep your records on your phone](https://github.com/dhikrtika/strugo/issues/32).

Android comes first, with iPhone support planned for later.

## Contributing

[@dhikrtika](https://github.com/dhikrtika) maintains the [server](server/) and [@Niel-1](https://github.com/Niel-1) develops the [app](app/).

Keep real receipts and `.env` files out of Git, and use only fictional data in examples and tests.

1. Pick one issue and create a branch from `main`.
2. Open a pull request against `main` and link the issue.
3. Ask a teammate for a review and wait for approval.
4. Choose **Squash and merge**.

## License

Strugo is available under the [MIT License](LICENSE).
