# DrawParty

A multiplayer draw-and-guess game for phones (iOS, Android) and computers. It's a static site, so it runs on GitHub Pages.

## Put it on GitHub Pages
1. Create a new repository, for example `drawparty`.
2. Upload **all** files and folders from this zip to the repository root: `index.html`, `app.js`, `style.css`, `words.js`, `sw.js`, `manifest.webmanifest`, `icons/` and `vendor/`.
3. In the repository, go to **Settings → Pages → Source: Deploy from a branch → main / (root) → Save**.
4. After about a minute the game is live at `https://<your-username>.github.io/drawparty/`.

## Play
- One person taps **Create game** and gets a 5-letter room code.
- Everyone else opens the same link and taps **Join** with that code, or uses the host's **Share invite link**.
- The host picks the settings: free-for-all or 2–4 teams, points to win, points per guess and for the drawer, time limit, difficulty, decks, and who can clear the canvas.
- Optional: in Safari or Chrome choose **Add to Home Screen** to install it like an app.

## How it works
- The **host's phone is the game server.** Other phones connect straight to it over WebRTC (PeerJS). On the same Wi-Fi, the drawing usually travels over your local network.
- Devices need internet briefly so they can find each other through the free PeerJS matchmaking server (`0.peerjs.com`).
- Only people with your room code can see or join the game.
- If the host's page reloads, open the site again and tap **Resume hosting**. Players reconnect automatically.
- Keep the host's screen on. The app asks the phone to stay awake during a game.

## Word decks
- Built-in: **Classic** (1,436 hand-picked words) and **Extended** (5,817 dictionary words), 7,253 in total.
- Add your own under **📚 Word decks**. You can import:
  - a `.txt` with one word per line, optionally `word,easy|medium|hard|expert`
  - a `.csv` in the same format
  - a `.json` like `{"name":"My deck","easy":[...],"medium":[...],"hard":[...]}`
- Custom decks are saved on that device. The **host's** decks are the ones used in a game.

## Testing on one computer
Open `index.html?local` in several tabs of one browser. They talk to each other directly, with no internet needed.

## Updating
After you change any file, bump `VERSION` in `sw.js` so installed phones pick up the new version.
