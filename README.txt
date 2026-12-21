DOODLE DASH   |   Draw and guess with friends

For GitHub Pages, use the five web files listed below and include Apache-2.0 with the word deck. No Firebase setup required. The server and Windows launcher are optional for local Wi-Fi only.

OPTIONAL LOCAL WI-FI
1. Extract the entire ZIP. Install Node.js LTS from https://nodejs.org on the host computer only.
2. On Windows double-click START-WINDOWS.cmd. On Mac or Linux, run node server.cjs from this folder.
3. Allow Node on your trusted private network if prompted. Keep this window open.
4. Open the printed Wi-Fi address (for example http://192.168.1.42:8080) on the host and phones. Use the same Wi-Fi. Do not use localhost on a phone. If several addresses are shown, use the host's Wi-Fi IPv4 address. Guest and campus networks may isolate devices. Try a private hotspot instead.
5. Create a room. Share its five-character code or tap Copy invite. Join before Start game. On HTTP you may need to copy the invite from the dialog. Close the server window to end hosting.
No dependencies to download after Node is installed. This is a casual, in-memory game for trusted networks. Do not expose the local server to the public internet.

GITHUB PAGES (internet required)
Upload index.html, style.css, app.js, game.js and decks.js together at the root of the same publishing folder. In repository Settings > Pages, choose Deploy from a branch, then select your branch and folder and save. Visit the published HTTPS page. No local Node required.
The host browser runs the game. Keep its tab open and in the foreground. A phone can host. Keep it awake. In the lobby, guests can scan the QR code and enter their names without typing a room code. Guests use the same site and room code. PeerJS loads from jsDelivr and uses PeerServer Cloud for WebRTC signaling. These third-party services and direct peer connections must work. Some networks block them. No private TURN relay is configured. Use LAN mode if joining fails. A host refresh ends the online room. Players may see network addresses. Play with people you trust.

HOW TO PLAY
Choose 2–30 player slots or 2–8 teams. Each team needs a player. The host also plays. Turns rotate in join order. Tap Reveal word to start the clock. Only the drawer's screen displays the answer until the turn ends. Do not mirror that screen to a TV. The online host controls game data, so this is not cheat-proof.
Everyone except the drawer may type a guess. The first correct guess scores for that person or team. Case, spaces, periods, apostrophes and hyphens are ignored. For spoken guesses, the drawer or host uses Award points. Pass reveals the answer. Next turn clears the canvas. Skip player handles an absent drawer. First to the target wins. Reset returns to the lobby.
Tap Pen to cycle line widths. By default only the drawer edits and the host can clear. Game options lets everyone edit, undo the latest stroke or clear.

WORD PACKS
Classic is the default, with 857 hand-selected everyday words and phrases. Challenge adds 6,443 dictionary-derived single words. It is automatically filtered, not individually reviewed. Expect some obscure, technical, awkward or potentially sensitive entries. Use Classic or your own deck for children. Select both packs to play all 7,300 cards. Cards are drawn without replacement until the selected deck runs out.
In Word packs choose Import pack. Use UTF-8 plain text, one prompt per line or simple comma-separated entries, no header or embedded commas, up to 80 characters each. See example-pack.txt. Import on the host only. Packs persist in that browser for the same site address until removed or site data is cleared. Reselect custom packs before creating a new room.

CREDITS
Challenge vocabulary was filtered from the English word list in Tesseract eng.traineddata (tessdata_fast, Apache 2.0). https://github.com/tesseract-ocr/tessdata_fast
The included Apache license applies to that source. Online mode uses PeerJS (MIT) https://github.com/peers/peerjs via CDN. The QR encoder is bundled in app.js with its MIT license.

