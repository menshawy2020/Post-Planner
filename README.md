# Post Planner

Daily Instagram and TikTok posts for aitracker.shop: slides, videos, captions, hashtags and a posted checklist.
Opens with your own username and password, and installs as an app on Android, iPhone and Windows.

- **Hosting:** GitHub Pages (static files in this repo, no build step).
- **Data:** Supabase project `post-planner` (tables `posts`, `clips`, `campaigns`, `requests`), locked by Row Level Security so only the one signed-in owner can read or write.
- **Slides and videos:** `media/<id>.bin`, encrypted (AES-256-GCM). The key is stored in Supabase and handed only to the signed-in owner, so the files in this public repo can't be opened by anyone else.
- **Sign-in:** username + password, one account only. The account is created on the site's first screen while a short setup window is open; after that nobody else can make one.
- **Claude buttons:** "Post with Claude", "Make reel", "Plan next week" and the Clips buttons save a request in the `requests` table. A Claude check every 12 hours reads the waiting requests, does the work and marks them done. You can see and cancel them under "Claude requests".

## Install as an app
- **Android (Chrome):** open the site, tap **Install app** (or menu ⋮ → Install app).
- **Windows (Chrome or Edge):** click **Install app** at the top, or the install icon in the address bar.
- **iPhone (Safari):** tap **Share → Add to Home Screen**.

## Files
| File | Purpose |
|---|---|
| `index.html` | The planner screen (Today, Week, Clips, Add post) |
| `shim.js` | Sign-in, Supabase storage, Claude requests, encrypted media, install button |
| `config.js` | Public project URL and publishable key (safe in a browser) |
| `pp.css` | Sign-in screen and requests panel styles |
| `manifest.webmanifest`, `sw.js`, `icons/` | Installable app. Bump `VERSION` in `sw.js` after editing app files |
| `media/` | Encrypted slides, videos and covers. `media/seed.bin` is the one-time copy of the old planner's posts |

See `CLAUDE.md` for how Claude reads and finishes requests.
