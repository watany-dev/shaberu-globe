# しゃべる地球儀Webアプリ

6歳の子ども向け。iPadのブラウザで開いて遊ぶWebアプリ。物理の地球儀は使わずアプリ単体。

## 画面
- 全画面3D地球儀（指で回転、ピンチで拡大）。ボタンは大きく少なく、6歳が一人で触れること最優先
- 国をタッチ → その国が光って、国名を音声で読み上げ＋国旗と首都を大きく表示
- 読み上げ・表示はひらがな中心（例:「ぶらじる。しゅとは ぶらじりあ」）

## モード（3つ）
1. じゆうにさわる: タッチした国を喋るだけ
2. くにさがし: 音声で「にほんは どこ？」→ 正解でファンファーレ
3. こっきクイズ: 国旗を見せて国をタッチ、または逆

## 音声: chibi-tts + chibi-yomi（逆瀬川ちゃん @gyakuse / Simulacra）
- ブラウザ内WebAssemblyで合成。サーバー不要、テキストは端末外に出ない
- npm: chibi-runtime。`load("chibi-tts")` → `speaker.speak(テキスト, {voice: "mio"})`
- 初回ダウンロード約10MB（chibi-yomi 6.8MB + chibi-tts 3.1MB）、以降キャッシュ
- 声は mio / yamato。10〜30秒の録音から声追加も可能（学習が必要）
- コード・重みとも Apache-2.0
- 参考: https://nyosegawa.com/posts/chibi-tts/ （ブログ）、simulacra-inc/chibi-tts、simulacra-inc/chibi-yomi、simulacra-inc/chibi-runtime
- 注意: スマホ/iPadでの速度は公式未計測。iPad実機で要確認。Web Workerで動かすのが推奨
- irodori-cpu / speech.cpp はモデルが大きくブラウザ不可のため不採用（事前生成用なら候補）

## データ
- 国境ポリゴン: Natural Earth（パブリックドメイン）
- 国名・首都・国旗: JSONを同梱し、通信なしで動く静的構成

## 置き場所
- 静的ホスティングに置き、iPadのホーム画面に追加して全画面起動

## 状態
- 2026-12-31 仕様確定。実装はこれから
