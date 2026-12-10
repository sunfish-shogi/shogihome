# Microsoft Store (APPX) パッケージ

Microsoft Store へ提出するための APPX パッケージのビルド方法と、動作確認の手順。

electron-builder は MSIX ターゲットを持たないため APPX (`.appx`) を作る。Store は APPX も受け付ける。

## ビルド

Windows 上でのみビルドできる (`makeappx.exe` などの Windows SDK ツールを electron-builder が取得して使う)。

```bash
npm run electron:appx
```

`dist/ShogiHome-<version>-x64.appx` が生成される。設定は `.electron-builder.config.mjs` の `appx` にある。

`makeappx.exe` などは electron-builder の `toolsets.winCodeSign: "1.1.0"` (Windows Kits 10.0.26100.0) から取得する
(`scripts/build.mjs` で APPX ビルド時のみ指定)。既定の旧ツールセット (`winCodeSign-2.6.0.7z`) は macOS 用の
シンボリックリンク (`libcrypto.dylib`, `libssl.dylib`) を含み、開発者モードでも管理者でもない Windows 環境では
`Cannot create symbolic link` で展開に失敗するため。

### 環境変数

Store 提出時は Partner Center の「製品 ID」→「パッケージ ID」で確認できる値を与える。

| 環境変数                                | Manifest の項目                   | 既定値         |
| --------------------------------------- | --------------------------------- | -------------- |
| `SHOGIHOME_APPX_IDENTITY_NAME`          | `Identity/@Name`                  | `ShogiHome`    |
| `SHOGIHOME_APPX_PUBLISHER`              | `Identity/@Publisher`             | 下記参照       |
| `SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME` | `Properties/PublisherDisplayName` | `Kubo Ryosuke` |

`SHOGIHOME_APPX_PUBLISHER` を省略した場合:

- 署名証明書 (`CSC_LINK`) が無ければ未署名の Store 提出用ビルドとなり、`CN=ms` が入る。
- 署名証明書があれば証明書のサブジェクトが使われる。

署名する場合、`Publisher` は証明書のサブジェクトと完全に一致していなければならない。
Store 提出用のパッケージは未署名でよい (Store 側で署名される)。

### バージョン

APPX のバージョンは `major.minor.patch.0` の 4 桁になる。プレリリース部分は落とされる
(`1.31.0-alpha.0` → `1.31.0.0`)。Store は 4 桁目が `0` であることを要求する。

### タイル画像

`build/appx/` に置いた画像が使われる。ファイル名に `.scale-*` や `.targetsize-*` の修飾子が付いた画像があると、
electron-builder は `makepri.exe` で `resources.pri` を作り、Windows が表示倍率や表示サイズに合う画像を選ぶ。
修飾子の無いファイル (`Square44x44Logo.png` など) は `scale-100` と候補が重複しないよう置かない。

| 画像                | 主な用途                                           | 余白                 |
| ------------------- | -------------------------------------------------- | -------------------- |
| `Square44x44Logo`   | スタートメニュー・タスクバー・エクスプローラーなど | なし                 |
| `StoreLogo`         | Store・インストーラー                              | なし                 |
| `Square150x150Logo` | Windows 10 のタイル (中)                           | アイコンは高さの 80% |
| `Wide310x150Logo`   | Windows 10 のタイル (横長)                         | アイコンは高さの 80% |

`Square44x44Logo` の `targetsize-*` は次の 3 系統を用意する (Microsoft のドキュメントでいずれも必須とされている)。

| 修飾子                               | 用途                       |
| ------------------------------------ | -------------------------- |
| `targetsize-*`                       | 既定 (プレート付き)        |
| `targetsize-*_altform-unplated`      | プレートなし・ダークテーマ |
| `targetsize-*_altform-lightunplated` | プレートなし・ライトテーマ |

プレートなしの画像が無いと、スタートメニューやタスクバーではプレート付きの画像が縮小して表示され、
他のアプリよりアイコンが小さく見える。ShogiHome のアイコンは明るい背景でも暗い背景でも見えるため、3 系統とも同じ画像を複製している。

`build/icon.png` (512x512) から ImageMagick で生成した (`build/appx` で実行):

```bash
src=../icon.png
# 基準サイズ × 倍率 (%) を四捨五入する
px() { echo $(( ($1 * $2 + 50) / 100 )); }
for s in 100 125 150 200 400; do
  # Square44x44Logo・StoreLogo: 余白なし
  a=$(px 44 $s); convert $src -resize ${a}x${a} -strip Square44x44Logo.scale-$s.png
  a=$(px 50 $s); convert $src -resize ${a}x${a} -strip StoreLogo.scale-$s.png
  # タイル: アイコンを高さの 80% にする
  i=$(px 120 $s); h=$(px 150 $s); w=$(px 310 $s)
  convert $src -resize ${i}x${i} -background none -gravity center -extent ${h}x${h} -strip Square150x150Logo.scale-$s.png
  convert $src -resize ${i}x${i} -background none -gravity center -extent ${w}x${h} -strip Wide310x150Logo.scale-$s.png
done
# スタートメニュー・タスクバーなど用。既定・ダークテーマ・ライトテーマの 3 系統に同じ画像を使う。
for t in 16 24 32 48 256; do
  convert $src -resize ${t}x${t} -strip Square44x44Logo.targetsize-$t.png
  cp Square44x44Logo.targetsize-$t.png Square44x44Logo.targetsize-${t}_altform-unplated.png
  cp Square44x44Logo.targetsize-$t.png Square44x44Logo.targetsize-${t}_altform-lightunplated.png
done
```

## ローカルでのインストール (動作確認用)

未署名の APPX はインストールできないため、自己署名証明書で署名したものを使う。PowerShell で:

```powershell
$cert = New-SelfSignedCertificate -Type Custom -Subject "CN=ShogiHomeTest" `
  -KeyUsage DigitalSignature -FriendlyName "ShogiHome APPX Test" `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
$password = ConvertTo-SecureString -String "test" -Force -AsPlainText
Export-PfxCertificate -Cert $cert -FilePath shogihome-test.pfx -Password $password
Export-Certificate -Cert $cert -FilePath shogihome-test.cer
```

この証明書で署名してビルドする:

```powershell
$env:CSC_LINK = "$PWD\shogihome-test.pfx"
$env:CSC_KEY_PASSWORD = "test"
$env:SHOGIHOME_APPX_PUBLISHER = "CN=ShogiHomeTest"
npm run electron:appx
```

インストールする PC で、まず証明書をコンピューターの「信頼されたユーザー」ストアに入れる。
LocalMachine のストアへの書き込みになるため、管理者権限の PowerShell で実行する (PC ごとに 1 回だけでよい):

```powershell
Import-Certificate -FilePath shogihome-test.cer -CertStoreLocation Cert:\LocalMachine\TrustedPeople
```

パッケージのインストールはユーザー単位なので、管理者権限は不要 (通常の PowerShell で実行する)。
`.appx` をダブルクリックしてアプリ インストーラーから入れてもよい:

```powershell
Add-AppxPackage .\dist\ShogiHome-<version>-x64.appx
```

アンインストールは `Get-AppxPackage ShogiHome | Remove-AppxPackage`。

## Store 提出用のビルド (GitHub Actions)

Store 提出用のパッケージは未署名でよいため、証明書は使わない (Store 側で署名される)。
Partner Center の「製品 ID」→「パッケージ ID」の値をリポジトリの Variables (Settings → Secrets and variables →
Actions → Variables) に登録しておく。いずれもパッケージの Manifest に書かれる公開情報なので Secrets にする必要はない。

| Variable                                | Partner Center の項目                   |
| --------------------------------------- | --------------------------------------- |
| `SHOGIHOME_APPX_IDENTITY_NAME`          | Package/Identity/Name                   |
| `SHOGIHOME_APPX_PUBLISHER`              | Package/Identity/Publisher              |
| `SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME` | Package/Properties/PublisherDisplayName |

Workflow の例 (`.github/workflows/store.yml`)。提出するタグを選んで手動で実行し、生成物の `.appx` を
Partner Center の提出画面からアップロードする。

```yaml
name: Microsoft Store

permissions:
  contents: read

on:
  workflow_dispatch:

jobs:
  appx:
    runs-on: windows-latest
    steps:
      - run: git config --global core.autocrlf false
      - uses: actions/checkout@... # 既存の Workflow と同じ
        with:
          persist-credentials: false
      - uses: actions/setup-node@... # 既存の Workflow と同じ
        with:
          node-version: "24.22.1"
          cache: "npm"
      - run: npm install -g npm@latest
      - run: npm ci --no-audit --no-fund --prefer-online
      # 値が無いと既定値 (Publisher は "CN=ms") で作られ、提出時に弾かれるため、先に検出する。
      - name: Check package identity
        shell: bash
        run: |
          for name in SHOGIHOME_APPX_IDENTITY_NAME SHOGIHOME_APPX_PUBLISHER SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME; do
            if [ -z "${!name}" ]; then
              echo "::error::$name is not set"
              exit 1
            fi
          done
        env:
          SHOGIHOME_APPX_IDENTITY_NAME: ${{ vars.SHOGIHOME_APPX_IDENTITY_NAME }}
          SHOGIHOME_APPX_PUBLISHER: ${{ vars.SHOGIHOME_APPX_PUBLISHER }}
          SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME: ${{ vars.SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME }}
      - run: npm run electron:appx
        env:
          SHOGIHOME_APPX_IDENTITY_NAME: ${{ vars.SHOGIHOME_APPX_IDENTITY_NAME }}
          SHOGIHOME_APPX_PUBLISHER: ${{ vars.SHOGIHOME_APPX_PUBLISHER }}
          SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME: ${{ vars.SHOGIHOME_APPX_PUBLISHER_DISPLAY_NAME }}
      - uses: actions/upload-artifact@... # 既存の Workflow と同じ
        with:
          name: appx
          path: dist/*.appx
          if-no-files-found: error
```

リリース Workflow に組み込む場合は、`node scripts/archive.mjs win <tag> appx` で
`release-<version>-appx.zip` を作れる。

## APPX 環境での注意点

APPX としてインストールされたアプリは通常のインストーラー版と以下の点で異なる。

- インストール先 (`C:\Program Files\WindowsApps\...`) は読み取り専用。
- `%APPDATA%` などへの書き込みはパッケージ専用の場所へリダイレクトされることがある
  (ファイルシステムの仮想化)。アンインストールすると消える。
- 子プロセス (USI エンジン) もパッケージのコンテキストで実行され、同じ制約を受ける。
- `process.windowsStore` が `true` になる。background では `isWindowsStore()` (`src/background/proc/env.ts`)、
  renderer では `isWindowsStore()` (`src/renderer/ipc/api.ts`) で判定する。

## Store 版での機能の違い

リダイレクトされた AppData 内のファイルは、パッケージ外で動くエクスプローラー・メモ帳・ブラウザーなどからは
見えない (`shell.openPath` で開いても見つからない)。そのため Store 版では AppData を参照する機能を提供しない。

- ログ
  - ファイルへ出力しない (設定に関わらず標準出力のみ)。インストーラー版から引き継いだ設定で有効になっていても同様。
  - アプリ設定の「開発者向け」タブのログ関連の項目 (ログの有効化・ログレベル・注意書き) を表示しない。
  - 「デバッグ」→「ログファイル」メニューを表示しない。
  - 一括変換ダイアログの「ログファイルを開く」ボタンと注意書きを表示しない。
  - CSA 通信対局ダイアログの「ログが無効になっている」警告を表示しない。
- 「フォルダ」→「開発者向け」メニュー (アプリ・設定・ログ・キャッシュ・ダウンロードしたエンジン) を表示しない。
- 「デバッグ」→「統計レポート」メニューを表示しない。

また、Store 版の更新は Microsoft Store が行うため、アプリ独自の更新確認を行わない。

- 起動時の自動更新確認 (`checkUpdates`) と手動更新確認 (`checkUpdatesManually`) は何もしない
  (GitHub Pages・GitHub API にアクセスしない)。
- ヘルプメニューの「最新版/安定版のリリースページを開く」「更新を確認」を表示しない。
- アプリ設定の「アプリバージョン」タブはインストール済みのバージョンのみ表示し、「更新を確認」ボタンを表示しない。

開発者ツールは無効にする (各ウィンドウの `webPreferences.devTools: false`)。「デバッグ」→「開発者ツール表示切り替え」も表示しない。

## 動作確認項目

- [ ] インストール・起動・アンインストール
- [ ] パッケージ外 (ドキュメントフォルダなど) に置いた USI エンジンの追加と設定の保存
- [ ] 対局 (人 vs エンジン、エンジン vs エンジン)
- [ ] 検討・解析・詰み探索
- [ ] エンジン自身のフォルダに設定・評価関数などを書き込むエンジン
- [ ] アプリ再起動後にエンジン設定・アプリ設定が残っていること
- [ ] 自動保存の出力先
- [ ] ログ・開発者向けフォルダ・統計レポートのメニューと設定項目が表示されないこと
- [ ] 棋譜ファイルの関連付けからの起動
- [ ] アプリの再起動を伴う操作 (`src/background/proc/instance.ts`)
- [ ] 更新確認・リリースページ・開発者ツールのメニューと表示が無く、更新通知が出ないこと
