# タグ検出アプリ

スマートフォンのカメラ映像からAprilTagとArUcoを検出するReactアプリです。Web Worker内のWASMで検出し、IDと四隅を映像に重ねます。枠線はAprilTagが緑、ArUcoが青です。

tag36h11には[ArUco3-CUDA](https://github.com/MasakazuTobeta/ArUco3-CUDA)のCPU動画検出器、ArUcoには同リポジトリのCPU検出器を使用します。組み込み版は `901fca55090feaea5378b10c67c3a008863258fc` に固定しています。

対応するfamilyは次のとおりです。

- AprilTagの `tag36h11`、`tag25h9`、`tag16h5`、`tagCircle21h7`、`tagCircle49h12`、`tagStandard41h12`、`tagStandard52h13`
- ArUcoの `DICT_4X4_*`、`DICT_5X5_*`、`DICT_6X6_*`、`DICT_7X7_*`。辞書サイズは50、100、250、1000

tag36h11以外のAprilTag familyにはAprilRoboticsのWASMを使用します。設定画面でfamilyを複数選択でき、ALLは全対応familyを検出します。同じ模様が複数のArUco辞書に含まれる場合は、選択中の最小辞書名で一度だけ表示します。複数の辞書を選ぶと、短い符号の `tag16h5` と `tagCircle21h7` はビットが完全に一致した場合に表示します。同じ四隅からマス数の異なる正方形タグを検出した場合は、マス数の多い方を優先します。

小さく映るArUcoを検出できるよう、探索時の画像の縮小を抑えています。マス数と訂正可能なビット数が同じArUco辞書はまとめて探索します。

## 元映像の録画

「元映像を録画」→「録画停止」→「動画を保存」で、検出枠やID、音声を含まないカメラ映像を端末に保存できます。録画とタグ検出は個別に開始・停止できます。録画中にパフォーマンス設定でカメラを再起動すると、その時点で録画が終了します。

録画にはブラウザのMediaRecorderを使います。映像はブラウザが対応する形式で圧縮され、保存前の動画はメモリ上に保持されます。ページを閉じる前に保存し、次の録画を始めるときは「×」で前の録画を閉じてください。

## 起動と確認

Node.js 20以降を使用します。ビルド済みの検出器を同梱しています。ブラウザにはWebAssembly SIMD対応が必要です。

```sh
npm ci
npm run dev
npm run build
npm run preview
npm test
npm run verify:detector
npm run verify:squaretag
```

「全力モード」を押すと、ブラウザに高解像度と高フレームレートを要求し、取得した映像をアプリ側で縮小せず、検出器が空くたびに新しいフレームを処理します。画面には映像の実解像度と、1秒あたりに処理を完了したフレーム数（検出FPS）が表示されます。実際の解像度とカメラのフレームレートは端末とブラウザが選ぶ組み合わせに依存します。もう一度押すと元の設定に戻ります。

カメラにはHTTPSまたはlocalhostと、ブラウザのカメラ権限が必要です。パフォーマンス設定で解像度と検出間隔を変更できます。モバイル端末での速度は端末と選択したfamilyに依存します。

## 検出器の再ビルド

Emscripten、CMake、Ninjaを用意して実行します。ソースの取得先とコミットはビルドスクリプトに固定しています。取得ソースとビルド中間物は `.cache/` に保存します。

```sh
npm run build:squaretag
npm run build:apriltag
```

ランタイムとライセンスは `public/vendor/` に出力されます。依存元とライセンスは[ATTRIBUTIONS.md](ATTRIBUTIONS.md)に記載しています。

## 公開とアプリ追加

mainへのpushでGitHub Pagesへ自動デプロイします。プロジェクトURLのパスはActionsが設定します。設定メニューからアプリを追加でき、iPhone / iPadでは「ホーム画面に追加」の手順を案内します。

初期デザインは[Figma](https://www.figma.com/design/xSEUrrSIayay4fRUtMSkyg/%E3%82%BF%E3%82%B0%E6%A4%9C%E5%87%BA%E3%82%A2%E3%83%97%E3%83%AA)をベースにしています。
