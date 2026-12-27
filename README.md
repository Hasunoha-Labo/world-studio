# World Studio

English · [日本語](README.ja.md) · [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2)

World Studio is the terrain and building editor we are developing for goccha-v2, a voxel simulation adventure built around a world model. We also want people making their first game to use the same tools. Build a room, place something for a friend to find, then see where they walked and revise the design.

| Drawn in World Studio | The same road in the game |
| --- | --- |
| ![A road, pine trees and a fence drawn beyond the last houses of the town](docs/images/drawn-in-studio.jpg) | ![A person in a red cape stands where the drawn road meets the paved street](docs/images/walked-in-game.jpg) |

## Try the editor

[Download the offline preview (HTML, about 3.5 MB)](https://github.com/Hasunoha-Labo/world-studio/releases/download/offline-2026-12-26/Goccha-Build.html?download=1)

Open **Goccha-Build.html** in a browser with WebGL. The interface is in Japanese. The file includes the terrain and the town, so you can play without installing goccha-v2 or any development tools.

1. Edit a building and open **作品** to turn it into a playable creation.
2. Add up to three things to find. Choose **あそぶ** to try the route from outside the building.
3. Check the path and the taps that went nowhere. Move a wall or an entrance and try again.

Use **けしゴム** (eraser) to remove things one at a time. On a phone, build with one finger and look around with two.

The browser keeps work in progress locally. Export a file to keep a separate copy. The online sharing shelf is unavailable in the offline build.

## Walk through your land in the game

World Studio takes its land and town from [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2). Change the ground or its height, then walk through that land in the game.

1. Use **地面** (ground) and **高さ** (height) to lay a road, raise the land, or place trees and fences.
2. Open **保存・読みこみ** (save and load) and enter a title and an author. The game shows both. You can leave them empty.
3. Choose **ゲーム用に保存（建物なし）** (save for the game, without buildings). If the world has no houses made with **建物** (building), the button says **ファイルに保存** (save to a file).
4. In the game, choose **ニューゲーム** (new game), then **描いた地図** (drawn map), and pick the map you saved.

If the game could not be played on your world, for example because nobody could stand where the journey starts, the save screen says why.

Houses made with **建物** do not go into the game yet, and neither does the inn the preview starts with. To keep them, choose **建物ごと保存（つづき用）** (save with buildings, to continue later). We are working on rooms built with the game's own furniture and exteriors, and on letting players enter those houses in the game.

Some things look different from the game. Tents and stone piles at the camps are not drawn. The edges of painted ground and the shapes of mountain rocks also differ.

## Build the offline version from source

With Git and Python 3.11 or newer, run

```sh
git clone https://github.com/Hasunoha-Labo/world-studio.git
cd world-studio
python3 world/build.py
```

The build embeds the terrain and town from [data.json](world/data.json) in `world/Goccha-Build.html`.

## Build and test the web version

Use Node.js 26 and npm alongside Python. Run these commands from the repository root.

```sh
npm ci
npx playwright install chromium
npm test
```

This builds the offline pages and web files, runs the API tests against local services and checks that the pages load. For the full browser suite, also run `npx playwright install webkit`, then `npm run test:editor`. The web build writes to `site/dist/`.

| Source | Purpose |
| --- | --- |
| [building.js](world/building.js) and [terrain.js](world/terrain.js) | Edit structures and terrain. |
| [studio-play.js](world/studio-play.js) | Stage a creation and record the visitor's path. |
| [eraser.js](world/eraser.js) | Remove what is visible under the pointer, topmost first. |
| [world-file.js](world/world-file.js) and [game-map.mjs](world/shared/game-map.mjs) | Write a drawn world in the game's map format and check that it can be walked in the game. |
| [town.js](world/town.js) | Assemble the houses of the game's town on screen. |
| [kit](world/kit/) | Furniture and exterior parts taken from goccha-v2. |
| [work.mjs](world/shared/work.mjs) | Validate creations and play records in the client and the Worker. |
| [site](site/) | Serve the sharing API with a Cloudflare Worker and D1. |

This snapshot comes from commit `d68991d` of 26 December 2026. It includes the editor, the land and town taken from goccha-v2, the sharing service and its [database migration](site/migrations/0001_shelf.sql). The configuration uses a placeholder database ID. No live service, credentials, deployment routes or exhibit machine setup are included.

[Try a route selection example](https://github.com/Hasunoha-Labo/research/tree/main/world-studio)
