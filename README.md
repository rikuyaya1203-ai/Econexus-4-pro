# Project AQUA, V1.0 Living Planet prototype (AI Water Meter inside)

A Chrome/Edge extension that counts the messages you send on ChatGPT, Claude (claude.ai), and Gemini (gemini.google.com) and shows an
**estimated** range of the water used, based on OpenAI's published figures
("Inference Water and Energy Use," Dec 9, 2026; July 2026 data).

## Install (developer mode)
1. Unzip this folder.
2. Open chrome://extensions and turn on Developer mode.
3. Click "Load unpacked" and choose the unzipped folder.
4. Open chatgpt.com, claude.ai, or gemini.google.com and send a message. A small badge appears; click the toolbar icon for details.

## How the estimate works
- Per query, low end = median query, high end = average query (includes heavy tasks).
- Direct (onsite cooling) water: 0.002 mL median, 0.97 mL mean.
- Indirect (power plant) water, U.S. grid: 0.55 mL median (excluding hydropower), 11 mL mean.
- The "Include water used at power plants" setting adds or removes the indirect part.
- Edit the numbers in estimate.js if better data appears.

## Living Planet (V1.0)
Click the toolbar icon, then "Open my planet".
- **Points:** +5 for visiting each day and +5 for reading each day's fact. Points do NOT come from using AI, so using more AI never earns more.
- **Evolution:** Your planet is a rotating, lit globe of the real Earth (drawn in code, no images or downloads): real continents and country borders from Natural Earth (public domain), with oceans, clouds, ice caps, and an atmosphere. The 12 plots sit on real places, such as Brazil, India, Japan, and France; hover over the planet to see the country. Mountains follow approximate real ranges and the climate bands follow latitude, but relief is generated, not real elevation data. It moves through four stages by lifetime points (0, 50, 150, 300): Awakening (dry and dusty), Growing, Thriving, Paradise (lush green with polar aurora). Drag it to spin; it pauses while you hover or design.
- **Design your area:** 12 plots. Forest (10 points), Lake (20), Waterfall (40, Stage 2), Creatures (15, Stage 3). Removing an item refunds its points.
- **Saved:** In browser sync storage next to your counts. No server, no accounts yet.
- **Not in V1.0:** the global planet, missions and quizzes (V1.1), accounts and cloud (V1.2, Supabase), world events and rankings (V1.3), and a full 3D engine. The Global planet panel is a placeholder, not a real score. A true 3D engine (Three.js) would have to be bundled inside the extension, since extensions cannot load scripts from the internet.
- It is a virtual game. Points do not plant real forests or save real water.

## Challenge and planet health (V1.2)
- **Challenge:** In the popup or on the planet screen, pick an opponent: Drizzle, Tide, or Flood (simulated AI users with light, medium, and heavy habits), or Past you (your own 7-day average). The live line says "You are winning!" or "You are losing!". Fewer messages wins. If you finish a day ahead of your opponent and you opened your planet that day, you earn 20 coins. Real-user duels need the online mode planned for V1.2; until then AI opponents stand in. Coins are only collected for now; what they buy is still undecided.
- **Planet health:** Oxygen, Atmosphere, and Water reserves are game scores (not real measurements) based on your forests and lakes, planet stage, recent AI use, and duel wins. Low atmosphere brings a brown haze over the globe.
- **Graphs:** messages per day for 14 days (with your opponent's marks), a week-over-week change, and a health history.
- Limits: the opponents are simulated, results are stored only on your device and sync, and anyone could cheat locally. A day with no counted messages counts as a win, so make sure the counter works first.

## Lobby, weekly goal, and Our Earth (V1.4)
- **Lobby:** the planet screen opens on a lobby with two worlds. **My Earth** is your own planet (challenge, health, graphs, plots). **Our Earth** is one shared planet.
- **Our Earth is a demo.** It is you plus 49 simulated AI players (labelled "AI" everywhere) so the planet has 50 players. They are not real people, and no real players are connected. A real shared planet needs an online server (planned); only a nickname and points would be shared, never message counts.
- **Weekly goal:** cut your AI messages by 50% compared with the previous week (Monday to Sunday) and earn 50 coins. Rules: the week before needs at least 10 counted messages, you must have opened your planet that week, and each week pays once. A progress bar compares this week so far with the same days last week.
- **Coin amounts:** a daily duel win pays 20 coins, the weekly goal pays 50. They are constants at the top of aqua.js (COIN_WIN, WEEKLY_COINS). Coins already earned before this version stay as they were.
- Limits: everything is stored on your device and can be edited by the user, and a broken counter looks like zero messages, so check the counter first.

## Break mode (V1.5)
- **Off by default.** In the popup, turn on "Break mode" and choose a daily limit in messages. The popup shows both numbers together, for example "20 messages ≈ 11 to 239 mL", because the water estimate is a wide range and the message count is the exact part.
- **Reaching the limit** starts a 1-hour break: a screen with a countdown covers the chatbot page (ChatGPT, Claude, or Gemini) and Enter cannot send. Nothing is logged out, no cookies are touched, and no extra permission is needed, so a half-written message is safe. After the hour you can chat again; each further message starts another break.
- **"I need it now"** ends the break at once (two clicks to confirm). That day pays no coins and the streak resets, so homework and work are never blocked.
- **Coins:** only for a finished day on which you stayed under your limit (fewer messages than the limit) and did not skip a break. A break is the result of reaching the limit, so it never pays. Base pay is 5 coins (LIMIT_COINS in aqua.js). Each extra day in a row multiplies it by 1.2 (STREAK_STEP), up to x3 (STREAK_CAP), which is reached on day 7 (15 coins). Days are paid when you next open the popup or the planet, up to 7 days back.
- **Changing the limit:** lowering it, or turning it on, works today. Raising it or turning it off applies from tomorrow, so it cannot be dodged after you reach it. Use "I need it now" for real emergencies.
- Limits: the limit counts messages from all three chatbots together, across your synced devices. It is a nudge, not a lock: the settings can be edited by the user, and a broken counter looks like zero messages.

## If nothing is counted
1. Reload the extension on chrome://extensions, then reload the chatbot tab.
2. Open the chatbot, click the toolbar icon, and read the line under the title. It says whether the extension is running on this tab and how many of your messages it can see.
3. Press F12, open the Console tab, and look for lines starting with [AI Water Meter]. "running on ..." means the script loaded; "counted ..." appears each time a message is counted.
On Claude, messages are counted when you press send (Enter or the send button), because claude.ai unloads and reloads old messages as you scroll, which would cause over-counting if the page were read. On ChatGPT and Gemini, counting uses two methods: it reads your messages on the page, and it also notices when you press send (Enter or the send button). The second one fills in if the page layout is not what the first expects. Enter that only confirms Japanese/Chinese/Korean text input is ignored.

## Other chatbots
All chatbots use the same estimate. The figures come from OpenAI's measurements of ChatGPT; other providers publish different or no per-query numbers, so for Claude and Gemini the estimate is a stand-in. Google has published a separate Gemini figure (median 0.24 Wh and 0.26 mL of onsite water per text prompt, Elsworth et al., 2025); you could use it for a Gemini-specific estimate. The popup shows today's messages per chatbot.
To add another chatbot: add an entry to SITES in content.js, its address to "matches" in manifest.json, and a label to SITE_LABELS in estimate.js.

## Backup and sync
Counts and settings are kept in chrome.storage.sync, so your browser account (Chrome or Edge sync) backs them up and carries them to your other devices. There is no separate login and no server of ours. This only works if you are signed in to the browser with sync turned on; otherwise the data stays on this device and syncs once you sign in. Each device writes its own keys, so devices never overwrite each other. Daily detail is kept for 60 days; older days are folded into one running total to stay under the sync storage limit. "Reset counts" erases counts on all synced devices. Counts from v0.1 move into sync automatically.

## Privacy
Only daily message counts and two settings are stored. Break mode adds three small items: your daily limit (and the days it changed), the time your current break ends, and which days you used "I need it now". Message text is never read or saved. Nothing is sent to any server of ours; the only network traffic is your browser's own account sync.

## Known limits
- Written without access to the live chatbot pages, so the page selectors in content.js are best guesses and untested: ChatGPT [data-message-author-role="user"], Claude [data-testid="user-message"], Gemini <user-query>. If a site changes its page or the guess is wrong, update the selector in content.js.
- It cannot see message length, so it cannot tell a short question from a long coding task. That is why it shows a range.
- A new chat may occasionally be counted twice if the page re-labels the message.
- Figures are company estimates for U.S. sites; your actual footprint depends on which data center and grid served you.


## Living Streets + Impact Dashboard (V1.6 prototype)
- **Impact dashboard:** shows today's and the last seven days' counted AI messages and the estimated water range using the existing estimate settings. The figures are estimates, not direct measurements.
- **Living Streets:** choose New Delhi, Tokyo, London, New York, Paris, or São Paulo and open Google Maps Street View at the city's coordinates. Street View opens in Google Maps in a new tab and coverage depends on Google imagery availability.
- **Personal street upgrades:** spend 10 coins to plant a virtual tree in the selected city. Per-city tree counts are saved in `chrome.storage.sync`. These are game objects, not real trees. The extension currently shows a stylized preview; it does not inject 3D objects into Google's Street View panorama.
- **Our Earth:** the simulated AI-player leaderboard has been removed. Community contributions are labelled as a local preview and sync only through the same browser sync account. A real shared world across different users requires an authenticated backend, shared database, and server-side validation; these are not included or represented as live.
- **Google Maps:** opening Street View uses a Google Maps URL. Embedded Street View, programmatic panorama controls, and accurately world-anchored 3D overlays require a configured Google Maps Platform API key, billing, and additional rendering work.
- **Privacy:** no AI message text is transmitted. Street upgrades are stored alongside the extension's synced game data.


## Living Streets + break rewards (V1.6.1)
- Globe clicks on land now resolve the clicked latitude/longitude and open the corresponding Street View location. Clicking an existing plot opens the plot's real coordinates.
- The Living Streets panel includes an on/off toggle and an embedded Google Maps Embed API Street View iframe. A Google Maps Platform API key with Maps Embed API enabled is required for the in-extension viewer. Without a key, AQUA opens the same location in Google Maps in a new tab.
- Configure the API key under Living Streets → Connect Google Street View. Restrict the key to Maps Embed API and apply a quota/budget. The API key is stored in Chrome sync storage; do not use an unrestricted production key.
- The embedded view is Google's real panorama. AQUA does not alter Google's source imagery or overlay 3D trees onto it; those augmented-reality overlays require a separate rendering integration and should be treated as a future feature.
- Break mode is now 20 minutes. Completing a break awards +10 AQUA coins once per break, including recovery after reopening a chatbot tab after the timer has elapsed. The chatbot overlay displays English/Japanese encouragement: “休憩したら、コインもらえる！” and a welcome-back reward screen.
- Skipping a break remains an emergency override and does not earn the break-completion reward.
