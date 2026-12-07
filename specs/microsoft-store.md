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

`build/appx/` に置いた画像が使われる。`build/icon.png` から ImageMagick で生成した:

```bash
cd build/appx
convert ../icon.png -resize 50x50 -strip StoreLogo.png
convert ../icon.png -resize 44x44 -strip Square44x44Logo.png
convert ../icon.png -resize 100x100 -background none -gravity center -extent 150x150 -strip Square150x150Logo.png
convert ../icon.png -resize 100x100 -background none -gravity center -extent 310x150 -strip Wide310x150Logo.png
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

### GitHub Actions の例

証明書をジョブ内で作れば Secrets は不要。生成物 (`.appx` と `.cer`) をダウンロードして上の手順で入れる。

```yaml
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
    - run: npm ci --no-audit --no-fund --prefer-online
    - name: Create test certificate
      shell: pwsh
      run: |
        $cert = New-SelfSignedCertificate -Type Custom -Subject "CN=ShogiHomeTest" `
          -KeyUsage DigitalSignature -FriendlyName "ShogiHome APPX Test" `
          -CertStoreLocation "Cert:\CurrentUser\My" `
          -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
        $password = ConvertTo-SecureString -String "test" -Force -AsPlainText
        Export-PfxCertificate -Cert $cert -FilePath "$env:RUNNER_TEMP\test.pfx" -Password $password
        New-Item -ItemType Directory -Force dist
        Export-Certificate -Cert $cert -FilePath dist\shogihome-test.cer
    - run: npm run electron:appx
      env:
        CSC_LINK: ${{ runner.temp }}\test.pfx
        CSC_KEY_PASSWORD: test
        SHOGIHOME_APPX_PUBLISHER: CN=ShogiHomeTest
    - uses: actions/upload-artifact@... # 既存の Workflow と同じ
      with:
        name: appx-test
        path: |
          dist/*.appx
          dist/shogihome-test.cer
```

Store 提出用 (未署名) にする場合は証明書の作成と `CSC_*` を除き、`SHOGIHOME_APPX_*` に
Partner Center の値を与える。リリース Workflow に組み込む場合は
`node scripts/archive.mjs win <tag> appx` で `release-<version>-appx.zip` を作れる。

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
