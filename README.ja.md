# World Studio

[English](README.md) · 日本語 · [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2/blob/main/README.ja.md)

World Studioは、世界モデルを有するボクセルシミュレーションアドベンチャー「goccha-v2」の地形や建物をつくる開発環境です。初めてゲームをつくる人も同じ道具で制作に参加できるように開発しています。部屋をつくり、友だちに探してほしいものを置いてみてください。どこを歩いたかを見て、設計を変えてもう一度試せます。

| World Studioで描いた道 | ゲームの中の同じ道 |
| --- | --- |
| ![町のはずれの家の先に描いた道、松の木、柵](docs/images/drawn-in-studio.jpg) | ![描いた道と町の石畳がつながるところに立つ、赤いマントの人](docs/images/walked-in-game.jpg) |

## 体験版で遊ぶ

[オフライン体験版をダウンロードする（HTML、約3.5 MB）](https://github.com/Hasunoha-Labo/world-studio/releases/download/offline-2026-12-26/Goccha-Build.html?download=1)

保存した **Goccha-Build.html** をWebGLに対応したブラウザで開きます。画面は日本語です。地形と町のデータが入っているので、ゲーム本体や開発環境をインストールせずに遊べます。

1. 建物を編集し、「作品」を開いて遊べる作品にします。
2. 探してほしいものを三つまで決めます。「あそぶ」を選び、建物の外から歩いてみます。
3. 歩いた道と、タップしても行けなかった場所を確認します。壁や入口を動かして、もう一度試してみてください。

作ったものは「けしゴム」で一つずつ消せます。スマートフォンでも、指一本で作り、二本で見回せます。

作りかけの世界はブラウザに残ります。別に保存したいときはファイルに書き出せます。作品を共有する「棚」はオフラインでは使えません。

## 作った地形をゲームで歩く

World Studioの土地と町は [goccha-v2](https://github.com/Hasunoha-Labo/goccha-v2/blob/main/README.ja.md) から取りこんだものです。地面や高さを変えると、その土地をゲームの中で歩けます。

1. 「地面」と「高さ」で道を引いたり、土地を高くしたり、木や柵を置いたりします。
2. 「保存・読みこみ」を開き、地図の名前と作者を書きます。どちらもゲームに表示されます。空のままでもかまいません。
3. 「ゲーム用に保存（建物なし）」を選びます。「建物」でつくった家がない世界では「ファイルに保存」と表示されます。
4. ゲームの「ニューゲーム」から「描いた地図」を開き、保存した地図を選びます。

出発する場所に立てないなど、ゲームで歩けない世界のときは、保存の画面に理由が出ます。

「建物」でつくった家は、最初から建っている宿も含めて、まだゲームに入りません。家も残すには「建物ごと保存（つづき用）」を選びます。ゲームと同じ家具と外観で部屋をつくり、その家にゲームの中で入れるように開発を進めています。

見え方にはゲームと違うところがあります。野営地のテントや石積みは画面に出ません。塗った地面の縁と、山の岩の形も異なります。

## ソースからオフライン版を作る

GitとPython 3.11以降を用意し、次のコマンドを実行します。

```sh
git clone https://github.com/Hasunoha-Labo/world-studio.git
cd world-studio
python3 world/build.py
```

[data.json](world/data.json) の地形と町を組み込んだ `world/Goccha-Build.html` ができます。

## ウェブ版のビルドとテスト

Pythonに加えてNode.js 26とnpmを使います。リポジトリの直下で実行してください。

```sh
npm ci
npx playwright install chromium
npm test
```

オフライン版とウェブ版を生成し、ローカル環境でAPIのテストと各画面が開くかの確認を行います。ブラウザテストをすべて実行するには、`npx playwright install webkit` でWebKitも用意し、`npm run test:editor` を使います。ウェブ版の出力先は `site/dist/` です。

| コード | 役割 |
| --- | --- |
| [building.js](world/building.js) と [terrain.js](world/terrain.js) | 建物や地形を編集します。 |
| [studio-play.js](world/studio-play.js) | 作品を遊べる状態にして、歩いた経路を記録します。 |
| [eraser.js](world/eraser.js) | 画面で見えている物を、上から一つずつ消します。 |
| [world-file.js](world/world-file.js) と [game-map.mjs](world/shared/game-map.mjs) | 描いた世界をゲームの地図の形式にし、ゲームで歩けるかを調べます。 |
| [town.js](world/town.js) | ゲームの町にある家を画面に組み立てます。 |
| [kit](world/kit/) | goccha-v2から取りこんだ家具と外観の部品です。 |
| [work.mjs](world/shared/work.mjs) | ブラウザ側とWorker側で作品やプレイ記録を検証します。 |
| [site](site/) | Cloudflare WorkerとD1で作品共有用のAPIを提供します。 |

2026年12月26日のコミット `d68991d` をもとに、エディタ、goccha-v2から取りこんだ土地と町、作品共有のコード、[データベースの初期設定](site/migrations/0001_shelf.sql) を収録しました。設定ファイルのデータベースIDは仮の値です。本番サービスへの接続情報、認証情報、公開先、展示用PCの設定は含みません。

[経路を選ぶ処理だけを試す](https://github.com/Hasunoha-Labo/research/blob/main/world-studio/README.ja.md)
