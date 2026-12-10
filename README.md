# 🏏 Cricket Auction Pro 2026

An ultra-luxury, real-time Cricket Auction Dashboard with 3D interactive player cards, Web Audio sound synthesizer, franchise bidding paddles, live stream OBS overlay, and WhatsApp/Instagram social media poster generator.

Designed for Box Cricket, Corporate Leagues, and Premier Tournaments (IPL style).

---

## 🌟 Key Features

1. **📺 4K Stage / Projector View:**
   - 3D perspective holographic player cards with dynamic lighting reflection.
   - Real-time highest bid counter with pulsing glow.
   - 15-second countdown timer with audio ticker.
   - Sold celebration with confetti fireworks and fanfare chords.

2. **🎙️ Auctioneer Command Desk:**
   - One-click bid increments (+2k, +5k, +10k, +25k) and custom bids.
   - Wooden gavel hammer strike sound effect.
   - Instant Undo / Rollback engine for accidental bids.
   - Unsold lot routing to Accelerated Round.
   - Random lottery draw.

3. **📱 Franchise Owner Bidding Paddle:**
   - Mobile-responsive console for team owners.
   - Real-time remaining purse, spent purse, and squad slot tracker.
   - Smart Max Safe Bid calculation (prevents overspending beyond required slots).
   - Instant touch paddle button.

4. **📂 CSV / Excel Bulk Importer & Exporter:**
   - Upload 100 to 1,000+ players from an Excel/CSV spreadsheet in 1 second.
   - Download sample CSV template.
   - Export full player auction status to CSV.

5. **📸 WhatsApp & Instagram "SOLD" HD Poster Generator:**
   - 1080x1080 square poster canvas rendering.
   - Direct PNG download and one-click WhatsApp share with preformatted text.

6. **🎥 OBS Studio Live Stream Transparent Overlay:**
   - 100% transparent background lower-third broadcast ticker.
   - Ready for OBS Studio, Streamlabs, and vMix (`?mode=obs`).

7. **⚡ Zero-Latency Multi-Window Sync:**
   - Native `BroadcastChannel` synchronization across multiple tabs and monitors in 1ms.

8. **🛡️ Franchise & Rules Manager:**
   - Create custom teams, assign logos/emojis, custom hex colors, owners, and purse budgets.
   - Configure bid slabs, timer duration, and currency (₹ INR, Points, Lakhs/Crores, USD).

---

## 🚀 Quick Start

### Prerequisites
- Node.js (v18+)
- npm or yarn

### Installation

```bash
# Clone the repository
git clone https://github.com/<your-username>/cricket-auction-pro.git

# Navigate to project directory
cd cricket-auction-pro

# Install dependencies
npm install

# Start local development server
npm run dev
```

Visit `http://localhost:5174/` in your browser.

---

## 🛠️ Built With
- **React 18** + **TypeScript**
- **Vite**
- **Tailwind CSS** (Luxury Obsidian Theme)
- **Lucide React** (Icons)
- **Canvas-Confetti** (Celebrations)
- **Web Audio API** (Zero-dependency sound synthesis)

## Administrator account on Coolify

Open the application's **Terminal** in Coolify and run:

```bash
npm run admin:create -- you@example.com "Your Name"
```

Enter and confirm a password of 12–128 characters when prompted. The input is hidden. This command creates an administrator or resets the password of an account with that email, promotes it to administrator, and signs out its existing sessions. Sign in at the normal application URL with that email and password to open the Admin Panel. Run the same command again to change the password. Do not pass the password on the command line or store it in the repository.

---

## 📄 License
MIT License. Created with ❤️ for cricket communities worldwide.

## Production runtime and QA

Set `DATABASE_URL`, `APP_ORIGIN` (the exact HTTPS site origin, without a trailing slash), and `PORT` in Coolify. Run `npm ci && npm run build`, then start with `npm start`. The server creates its PostgreSQL tables and indexes at startup. Configure a health check at `/api/health`.

Auction bids, SOLD/UNSOLD, undo, reset, and accelerated rounds commit on the server. Concurrent commands are serialized per tournament. Stage, paddles, spectator pages, and OBS refresh live state every two seconds. Public OBS links must include `?mode=obs&tournamentId=YOUR_TOURNAMENT_ID`.

Pending organizer changes are retained in this browser under the signed-in user's ID and retried after save failures. A save warning means the change has not reached PostgreSQL. Auction commands require an online server connection. Sign out after pending changes finish saving.

Registration receipts are submitted for manual review; attaching a screenshot does not verify a payment with a payment provider. No payment gateway credentials are required for this manual UPI workflow. JSON backups include tournaments, teams, players, tournament rules, and live state; they exclude passwords and sessions. Restore merges records and must use the original organizer accounts for an administrator backup.

### Automatic SOLD messages on WhatsApp

In **Teams → Add Team** or **Teams → Edit Team**, enable **Sold player WhatsApp** and save that team's WhatsApp group and CricHeroes invite links. Enable it only when you have permission to contact the players. The recipient is the registered Indian mobile number.

Configure these server environment variables in Coolify:

- `WHATSAPP_PHONE_NUMBER_ID` — WhatsApp Business sender's phone number ID.
- `WHATSAPP_ACCESS_TOKEN` — server-side token with WhatsApp messaging permission.
- `WHATSAPP_GRAPH_API_VERSION` — supported Graph API version, including the leading `v`.
- `WHATSAPP_SOLD_TEMPLATE` — approved template name.
- `WHATSAPP_TEMPLATE_LANGUAGE` — the approved template's language code. Defaults to `en`.

Create a Meta message template with positional body variables in this order and use its approved name and language:

```
Hi {{1}}, your auction result for {{2}} is confirmed.
You were sold to {{3}} for {{4}}.
Join your team WhatsApp group: {{5}}
Join your team on CricHeroes: {{6}}
See you on the field!
```

Once the sender is configured, newly confirmed sales queue messages from the server, including sales settled by the countdown. Existing SOLD players aren't backfilled. The `sold_whatsapp_outbox` table records submission outcomes. `accepted` means Meta accepted the request. Ambiguous submissions are marked `uncertain` and are not automatically resent to avoid duplicate notifications.
