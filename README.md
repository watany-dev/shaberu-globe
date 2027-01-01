# しゃべる地球儀 Web アプリ

6歳の子ども向けの、iPad のブラウザで遊ぶ地球儀。日本を中心に開き、1本指で回し、2本指を広げると拡大、つまむと縮小できます。地球儀の右上にある「もどす」で、いつでも日本を中心とした最初の大きさに戻ります。クイズの進み具合やカードの内容はそのままです。PC ではドラッグとマウスホイールも使えます。

## 遊び方

- **じゆうにさわる**：国や地域に触れると地図上で光り、国旗・名前・首都（地域によっては中心の町）を表示して読み上げます。海を触っても国は選択されません。
- **くにさがし**：「にほんは どこ？」のような音声に答えて、地球儀で国を探します。
- **こっきクイズ**：大きく表示された国旗を見て、地球儀でその国を探します。

クイズは大きい国やなじみのある国16か国が対象です。正解はファンファーレとほめ言葉、不正解は「ちがうよ、もういちど」。3回まちがえると正解の国に地球儀が向き、その国が光ります。

## 起動・ビルド

Node.js 22.12 以上（確認環境は Node.js 24）と npm が必要です。通常の起動・ビルドに Python や音声モデルは不要です。

```sh
npm ci
npm run dev       # ターミナルに表示された URL を開く（既定: http://localhost:5173）

npm run build     # dist/ に静的ファイルを出力
npm run preview   # ビルド済みの dist/ を確認（既定: http://localhost:4173）
```

同じ LAN 上で試す場合は、iPad で開発マシンの LAN IP とポートを指定します。配信する場合は `dist/` の内容を静的 HTTP サーバーに配置し、`.mp3` を `audio/mpeg` で配信してください。実行時の外部 CDN や API は不要です。`file://` での直接起動や、オフラインキャッシュによる再起動は対象外です。

### 自動テスト

```sh
npx playwright install chromium    # 初回のみ。Linux で OS 依存が不足する場合は --with-deps
npm run build
npm test
npm run verify:audio               # Python 3 と FFmpeg が必要。モデル不要
```

Playwright はビルド済みアプリを Headless Chromium のデスクトップ幅と iPad 相当のタッチ付きビューポートで検証します。スクリーンショットの既定の出力先は `test-results/screenshots/`（`SCREENSHOT_DIR` で変更可）です。

## 音声方式と再生成

[chibi-tts](https://github.com/simulacra-inc/chibi-tts) の **mio** と [chibi-yomi](https://github.com/simulacra-inc/chibi-yomi) で固定文を配布前に合成し、24 kHz モノラルの MP3 を同梱します。文面が有限なので、端末へのモデル配布や地球儀描画と競合する推論が不要な方式を選びました。ブラウザ内 WASM 合成は採用していません。端末では最初の操作から同じ `<audio>` 要素で再生し、連打で前の音を止めます。

`scripts/audio.py` は国・地域、クイズ、案内・反応音声を生成し、国・地域 ID・表示文・合成入力・ファイルの対応を [`public/audio/manifest.json`](public/audio/manifest.json) に記録します。再生成には FFmpeg（`libmp3lame` 有効）、Python 3.12 と chibi の Python 環境を使います。

```sh
# この VM の既存環境を利用し、欠けた MP3 だけ生成する
CHIBI="$HOME/workspace/chibi-tts"
"$CHIBI/.venv/bin/python" scripts/audio.py --models "$CHIBI" --missing-only

# 読みを修正した音声だけ再生成する（ID は manifest.json を参照）
"$CHIBI/.venv/bin/python" scripts/audio.py --models "$CHIBI" --only country-CHN country-RUS

# 全件を作り直す（既存 MP3 は上書き）
"$CHIBI/.venv/bin/python" scripts/audio.py --models "$CHIBI"
npm run verify:audio
npm run build
```

別環境では、下記の Python パッケージとモデルを生成用に準備します。モデルはアプリには同梱しません。

```sh
CHIBI="$HOME/workspace/chibi-tts"
python3.12 -m venv "$CHIBI/.venv"
. "$CHIBI/.venv/bin/activate"
python -m pip install --index-url https://download.pytorch.org/whl/cpu 'torch==2.16.0'
python -m pip install 'numpy==2.5.5' 'huggingface_hub==1.33.0' \
  'chibi-tts @ git+https://github.com/simulacra-inc/chibi-tts@862e58717ac5bc9373e6dd9b2f7b6172d6d095bf' \
  'chibi-yomi @ git+https://github.com/simulacra-inc/chibi-yomi@1411ef4a15374c33605bfeb0561f45c3e50770c6'
hf download simulacra-inc/chibi-tts config.json model.safetensors \
  --revision f1d97065f3bd87586e2af41aef24e9acc8569c95 --local-dir "$CHIBI/chibi-tts"
hf download simulacra-inc/chibi-yomi config.json model.safetensors words.tsv \
  --revision d76d99c3c193db5bdd3086cb1723e80fb70749fd --local-dir "$CHIBI/chibi-yomi"
```

読みの調整は `scripts/audio.py` の `COUNTRY_SPOKEN`・`CITY_SPOKEN`（合成用の表記）、または `READINGS`（文ごとの明示的な chibi-yomi 読み）で行い、表示文は変えません。ビルド後の再生 URL には MP3 の内容に応じたバージョンが付きます。

検証スクリプトは地図とラベルの ID、マニフェストとファイル集合を照合し、全件をデコードして長さと非無音を検査します。`--missing-only` は文面を変更した既存 MP3 を更新しないのでご注意ください。

## 地球儀の描画方式

WebGL の3Dメッシュではなく、D3 の正射影と Canvas 2D で球体を表現しています。手前の半球にクリップして投影した `Path2D` を描画と `isPointInPath` の両方で使うため、海や裏側を国として誤選択せず、拡大しても見えている国境と判定を揃えられます。iPad の描画負荷を抑えるために、境界を簡略化し、描画を `requestAnimationFrame` にまとめ、カメラやサイズが変わったときだけ投影を更新し、Canvas の描画解像度は DPR 2 までに制限します。実機のフレームレートは未計測です。

## データとライセンス

- **国境・地図属性**：[Natural Earth 5.1.2](https://github.com/nvkelso/natural-earth-vector/tree/v5.1.2) の [1:50m Admin 0 Countries GeoJSON](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_admin_0_countries.geojson)（[パブリックドメイン](https://www.naturalearthdata.com/about/terms-of-use/)）。国と地域の計242件。小さい地域の形状を残しながら簡略化した TopoJSON を `src/data/world.json` に同梱しています。境界と地域の区分はデータセットに従います。
- **表示名・首都**：編集用のひらがな表は [`scripts/countries.tsv`](scripts/countries.tsv)。Natural Earth の日本語名と国旗用の2文字コードを合わせて `src/data/countries.json` を生成します。国旗には OS の絵文字を使い、コードのない地域には地球のアイコンを表示します。
- **音声**：chibi-tts・chibi-yomi（逆瀬川ちゃん / Simulacra）のコードとモデルは Apache-2.0。ライセンス本文は [`public/licenses/chibi-Apache-2.0.txt`](public/licenses/chibi-Apache-2.0.txt)。配布するのは生成済み音声のみです。
- **バンドルしたライブラリ**：D3 Geo、D3 Array、InternMap、TopoJSON Client のライセンスは [`public/licenses/`](public/licenses/) に同梱しています。

地図やラベルを更新する場合は、上記 GeoJSON を手元に保存し、`npm run data -- /path/to/ne_50m_admin_0_countries.geojson` を実行します。音声の文面に影響する変更の後は MP3 とマニフェストを更新します。

## 実装・確認状況

3モードを実装済みです。デスクトップ幅・iPad 相当幅で、選択とハイライト、音声ファイルの再生呼び出し、両クイズの正解・不正解・ヒント、ドラッグ・ズーム・表示のリセットを自動確認しています。**iPad 実機での確認は未実施**です。Safari の初回再生、実機のピンチや描画の滑らかさ、国名・首都の全音声の聴取校正は未確認です。[GitHub Pages で公開しています](https://watany-dev.github.io/shaberu-globe/)。
