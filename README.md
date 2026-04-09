# Etsy Analytics

A personal, self-hosted web app for researching Etsy listings and shop performance using the [Etsy Open API v3](https://developers.etsy.com/documentation/).

> **For Etsy App Reviewers:** This application is for **personal, private use only** by the developer/owner. It is not a commercial product, not offered as a service to others, and will not be distributed or monetised. All data is used solely for the owner's own market research and is never stored, sold, or shared.

---

## Purpose

This tool helps the app owner analyse Etsy's marketplace for their own research — similar to how a seller might manually browse Etsy search results and shop pages, but aggregated into a single dashboard. It does not scrape, bulk-export, or store any Etsy data beyond what is shown on-screen in real time.

### Features

**Keyword Research**
- Search Etsy's active listings by keyword
- View price ranges, average favorites, average views, and listing age
- Competition scoring to gauge how saturated a niche is
- Sortable results table with clickable listing detail cards

**Shop Analysis**
- Enter any public Etsy shop name to view its profile
- Displays total sales, active listing count, review average, and shop age
- Estimated average monthly sales (derived from public `transaction_sold_count`)
- Per-listing breakdown of views, favorites, engagement rate, and estimated daily views

**Listing Detail**
- Full listing stats in a modal (views, favorites, price, quantity, tags)
- Images, description excerpt, and a direct link to the listing on Etsy
- One-click navigation to the listing's shop analysis

---

## OAuth Scopes Requested

| Scope | Reason |
|---|---|
| `listings_r` | Read public listing data (title, price, views, favorites, images, tags) |
| `shops_r` | Read public shop data (sales count, listing count, review average) |

No write scopes are requested. No orders, billing, private messages, or user account data are accessed.

---

## Data Usage

- **No data is stored.** All API responses are processed in-memory and returned directly to the browser. Nothing is written to a database or file.
- **No data is shared.** The app runs locally on the owner's machine (`localhost`). It is not deployed to a public server.
- **No third parties.** There are no analytics trackers, advertising integrations, or third-party data processors.

---

## Technical Stack

- **Backend:** Node.js + Express (API proxy to keep credentials server-side)
- **Frontend:** Vanilla HTML, CSS, and JavaScript — no external frameworks
- **Auth:** OAuth 2.0 with PKCE (S256), access token auto-refresh
- **Sessions:** In-memory server session, not persisted

---

## Setup (for the owner)

```bash
# 1. Clone the repo
git clone https://github.com/m0nk3yuk/etsy-app
cd etsy-app

# 2. Install dependencies
npm install

# 3. Configure credentials
cp .env.example .env
# Edit .env and add your ETSY_CLIENT_ID (keystring)

# 4. Start the server
npm start
# → http://localhost:3000
```

---

## Contact

This app is registered under a personal Etsy developer account and is used exclusively by its owner for private market research. It is not affiliated with Etsy, Inc.

---

The term 'Etsy' is a trademark of Etsy, Inc. This application uses the Etsy API but is not endorsed or certified by Etsy.
