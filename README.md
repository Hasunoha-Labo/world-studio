# World Studio

English · [日本語](README.ja.md) · [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2)

World Studio is the terrain and building editor we are developing for goccha-v2, a voxel simulation adventure built around a world model. We also want people making their first game to use the same tools. Build a room, place something for a friend to find, then see where they walked and revise the design.

## Try the editor

[Download the offline preview (HTML, about 3.2 MB)](https://github.com/Hasunoha-Labo/world-studio/releases/download/offline-2026-12-25/Goccha-Build.html?download=1)

Open **Goccha-Build.html** in a browser with WebGL. The interface is in Japanese. The file includes the terrain, so you can play without installing goccha-v2 or any development tools.

1. Edit a building and open **作品** to turn it into a playable creation.
2. Add up to three things to find. Choose **あそぶ** to try the route from outside the building.
3. Check the path and the taps that went nowhere. Move a wall or an entrance and try again.

Use **けしゴム** (eraser) to remove things one at a time. On a phone, build with one finger and look around with two.

The browser keeps work in progress locally. Export a file to keep a separate copy. The online sharing shelf is unavailable in the offline build.

## Walk through your land in the game

You can walk through a world without rooms in [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2). The preview starts with an inn that has rooms, so clear it before you draw.

1. Open **保存・読みこみ** (save and load) and choose **ぜんぶ消して、はじめの地図にする** (clear everything and return to the first map). This removes the inn and anything you have made. To keep your work, choose **ファイルに保存** (save to a file) first.
2. Lay a road, raise the ground, or place trees and fences.
3. Open **保存・読みこみ** again and choose **ファイルに保存**.
4. In the game, choose **ニューゲーム** (new game), then **描いた地図** (drawn map), and pick the map you saved.

The game cannot open worlds with rooms yet. We are working on rooms built with the game's own furniture and exteriors, and on letting players enter those houses in the game.

## Build the offline version from source

With Git and Python 3.11 or newer, run

```sh
git clone https://github.com/Hasunoha-Labo/world-studio.git
cd world-studio
python3 world/build.py
```

The build embeds the terrain from [data.json](world/data.json) in `world/Goccha-Build.html`.

## Build and test the web version

Use Node.js 26 and npm alongside Python. Run these commands from the repository root.

```sh
npm ci
npx playwright install chromium
npm test
```

This builds the offline pages and web files, runs the API tests against local services and checks that the pages load. Use `npm run test:editor` for the full browser suite. The web build writes to `site/dist/`.

| Source | Purpose |
| --- | --- |
| [building.js](world/building.js) and [terrain.js](world/terrain.js) | Edit structures and terrain. |
| [studio-play.js](world/studio-play.js) | Stage a creation and record the visitor's path. |
| [eraser.js](world/eraser.js) | Remove what is visible under the pointer, topmost first. |
| [game-map.mjs](world/shared/game-map.mjs) and [building.mjs](world/shared/building.mjs) | Convert buildings and terrain to the game's map format. The editor does not use this yet. |
| [kit](world/kit/) | Furniture and exterior parts taken from goccha-v2. |
| [work.mjs](world/shared/work.mjs) | Validate creations and play records in the client and the Worker. |
| [site](site/) | Serve the sharing API with a Cloudflare Worker and D1. |

This snapshot comes from commit `8ad3e19` of 25 December 2026. It includes the editor, a prepared world, the sharing service and its [database migration](site/migrations/0001_shelf.sql). The configuration uses a placeholder database ID. No live service, credentials, deployment routes or exhibit machine setup are included.

[Try a route selection example](https://github.com/Hasunoha-Labo/research/tree/main/world-studio)
