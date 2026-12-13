# タグ検出アプリ

スマートフォンのカメラ映像からAprilTagとArUcoを検出するReactアプリです。Web Worker内のWASMで検出し、IDと四隅を映像に重ねます。枠線はAprilTagが緑、ArUcoが青です。

tag36h11には[ArUco3-CUDA](https://github.com/MasakazuTobeta/ArUco3-CUDA)のCPU動画検出器、ArUcoには同リポジトリのCPU検出器を使用します。組み込み版は `901fca55090feaea5378b10c67c3a008863258fc` に固定しています。

対応するfamilyは次のとおりです。

- AprilTagの `tag36h11`、`tag25h9`、`tag16h5`、`tagCircle21h7`、`tagCircle49h12`、`tagStandard41h12`、`tagStandard52h13`
- ArUcoの `DICT_4X4_*`、`DICT_5X5_*`、`DICT_6X6_*`、`DICT_7X7_*`。辞書サイズは50、100、250、1000

tag36h11以外のAprilTag familyにはAprilRoboticsのWASMを使用します。設定画面でfamilyを複数選択でき、ALLは全対応familyを検出します。同じ模様が複数のArUco辞書に含まれる場合は、選択中の最小辞書名で一度だけ表示します。選択する辞書が多いほど処理量が増えます。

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
