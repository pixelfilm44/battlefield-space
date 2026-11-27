# BattleField Space

A two-player online hidden-rank strategy game with a neon sci-fi look. It uses the classic 10×10 board with two central "void rifts", 40 units per side, plus these house rules:

- **Hidden attackers:** an attacker that wins never reveals its rank to the enemy.
- **Equal ranks:** the attacker wins and keeps the square.
- **Memory:** ranks seen in a battle are shown only during that battle; afterwards every enemy unit is hidden again.
- **Fortress:** if your flag is fully sealed by your own bombs (board edges and rifts count as walls) and the enemy has no miners left, you win.
- Only miners can remove bombs.

Every battle ends with the winner firing a randomly chosen laser (beam, pulse bolts, helix, railgun, lightning) and the loser going out with a random explosion (burst, shockwave, shatter, implode, disintegrate, nova). Bombs set off a big detonation, defused bombs fizzle, and a captured flag gets a mega-blast.

## Run it

```bash
npm install
npm start
```

Open http://localhost:3000, click **Create Battle**, then send the invite link to your friend, or pick a difficulty and click **Play vs Computer**.

The computer opponent (`ai.js`) plays fair: it only sees what a human in its seat would see. Easy forgets ranks quickly and makes mistakes, Normal remembers for a while, and Hard remembers every rank it has seen.

- **Same Wi-Fi:** your friend opens `http://<your-computer's-LAN-IP>:3000/?room=CODE`.
- **Render:** this repo includes `render.yaml`. In the Render dashboard choose **New → Blueprint**, pick the repo, and click **Apply**. The free plan sleeps after about 15 minutes idle (the first visit then takes ~30 s to wake), and games in progress are lost when it restarts.
- **Elsewhere:** deploy the folder to any Node host (Render, Railway, Fly.io…; it reads `PORT` from the environment), or open a temporary tunnel, for example `npx cloudflared tunnel --url http://localhost:3000`.

To test alone, open two browser tabs; each tab is a separate player.

## Files

- `ai.js`: the computer opponent.
- `server.js`: HTTP + WebSocket server. It holds the real game state and only ever sends each player what they are allowed to see.
- `public/rules.js`: rules shared by server and client (movement, battle outcomes, fortress check).
- `public/client.js`: UI, deployment, input and battle choreography.
- `public/fx.js`: canvas laser/explosion effects and synthesized WebAudio sound.
- `public/style.css`, `public/index.html`: neon UI.
