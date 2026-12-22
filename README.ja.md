# World Studio

[English](README.md) · 日本語 · [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2/blob/main/README.ja.md)

World Studioは、世界モデルを備えたボクセルシミュレーションアドベンチャー「goccha-v2」の地形や建物をつくる開発環境です。初めてゲームをつくる人も同じ道具で制作に参加できるように開発しています。部屋をつくり、友だちに探してほしいものを置いてみてください。どこを歩いたかを見て、設計を変えてもう一度試せます。

## 体験版で遊ぶ

[オフライン体験版をダウンロードする（HTML、約3.1 MB）](https://github.com/Hasunoha-Labo/world-studio/releases/download/offline-2026-12-23/Goccha-Build.html?download=1)

保存した **Goccha-Build.html** をWebGLに対応したブラウザで開きます。画面は日本語です。地形データが入っているので、ゲーム本体や開発環境をインストールせずに遊べます。

1. 建物を編集し、「作品」を開いて遊べる作品にします。
2. 探してほしいものを三つまで決めます。「あそぶ」を選び、建物の外から歩いてみます。
3. 歩いた道と、タップしても行けなかった場所を確認します。壁や入口を動かして、もう一度試してみてください。

作りかけの世界はブラウザに残ります。別に保存したいときはファイルに書き出せます。作品を共有する「棚」はオフラインでは使えません。

## ソースからオフライン版を作る

GitとPython 3.11以降を用意し、次のコマンドを実行します。

```sh
git clone https://github.com/Hasunoha-Labo/world-studio.git
cd world-studio
python3 world/build.py
```

[data.json](world/data.json) の地形を組み込んだ `world/Goccha-Build.html` ができます。

## ウェブ版のビルドとテスト

Pythonに加えてNode.js 26とnpmを使います。リポジトリの直下で実行してください。

```sh
npm ci
npx playwright install chromium
npm test
```

オフライン版とウェブ版を生成し、ローカル環境でAPIのテストと各画面が開くかの確認を行います。ブラウザテストをすべて実行するには `npm run test:editor` を使います。ウェブ版の出力先は `site/dist/` です。

| コード | 役割 |
| --- | --- |
| [building.js](world/building.js) と [terrain.js](world/terrain.js) | 建物や地形を編集します。 |
| [studio-play.js](world/studio-play.js) | 作品を遊べる状態にして、歩いた経路を記録します。 |
| [work.mjs](world/shared/work.mjs) | ブラウザ側とWorker側で作品やプレイ記録を検証します。 |
| [site](site/) | Cloudflare WorkerとD1で作品共有用のAPIを提供します。 |

開発時のコミット `38a790c` をもとに、エディタ、生成済みの世界、作品共有のコード、[データベースの初期設定](site/migrations/0001_shelf.sql) を収録しました。設定ファイルのデータベースIDは仮の値です。本番サービスへの接続情報、認証情報、公開先、展示用PCの設定は含みません。

[経路を選ぶ処理だけを試す](https://github.com/Hasunoha-Labo/research/blob/main/world-studio/README.ja.md)
