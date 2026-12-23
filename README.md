# franco

A personal finance web app: log income and expenses, see what is left to spend this month, and compare year by year. Installable on the phone, usable offline.

<p>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/home-dark.webp"><img src="docs/home.webp" alt="Home" width="32%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/yearly-dark.webp"><img src="docs/yearly.webp" alt="Yearly stats" width="32%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="docs/wealth-dark.webp"><img src="docs/wealth.webp" alt="Wealth" width="32%"></picture>
</p>

<sub>Sample data.</sub>

## What it does

- **Home**: what is left to spend this month, fixed costs, trips, what is due soon
- **Stats**: monthly report and yearly comparison, in EUR or CHF
- **Wealth**: accounts, investments, look-through of funds, path to financial independence
- **Taxes**: an estimate for the canton of Zürich, tested against the published tariffs (the municipal rate is an example value to replace with your own)
- **Offline**: opens from the last saved data and syncs changes when the connection is back

## Built with

React, TypeScript, Vite, Supabase (Postgres, Auth, Edge Functions).

## About this repository

This is a public copy of a private project, for reading. It holds the app, the edge functions and the tax reference tables. The rest of the database schema is **not** included, so it does not run end to end as it is.

```sh
npm install
npm run build
npm run test:tax && npm run test:fire && npm run test:extras
```

To run the interface, copy `.env.example` to `.env.local` and fill in your own Supabase project.

The tax figures are estimates, not tax advice.

Made by [Francesco Pistore](https://franzpisto.com).
