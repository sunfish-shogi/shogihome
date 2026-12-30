# 定跡の WebAssembly 版

定跡ファイルの読み込み・検索・保存を WebAssembly (Rust) で行う仕組み。
目的は大きな定跡ファイルを扱う際の速度向上であり、JavaScript 版を段階的に置き換える。

## 方針

- SBK 形式・YBB 形式・Apery 形式の WebAssembly 版は常に On-the-fly モードで動作する。in-memory モードは持たない。
  - 元のファイルの内容と索引は WebAssembly 側で保持する。
  - 小さいファイルでも On-the-fly モードで開くため、JavaScript 版の in-memory モードとは保存結果が異なる
    (State の ID を振り直さない)。どちらも ShogiGUI で読み込める正しい SBK である。
- やねうら王形式の WebAssembly 版は、JavaScript 版と同じく On-the-fly 閾値で in-memory モードと
  On-the-fly モードを切り替える (局面順に整列されていないファイルも in-memory モードでは開けるため)。
  - On-the-fly モードでは、元のファイルをメモリに読み込まず、必要な部分を WebAssembly 側からその都度読む。
  - in-memory モードでは、ファイル全体を WebAssembly のメモリに読み込む。
- 編集内容 (in-memory のエントリー) は JavaScript 側の `Map` で保持し、保存時に WebAssembly 側へ渡す。
- 形式ごとに WebAssembly 版を作る。WebAssembly 版がまだ無い形式・モードは、設定によらず JavaScript 版で開く。
- 形式間の変換は、JavaScript 版と WebAssembly 版の間では連携しない。
  WebAssembly 版で開いた定跡は、JavaScript 版と同じく SBK 形式・やねうら王形式・YBB 形式の間と、
  それらから Apery 形式へ変換できる (Apery 形式から他の形式へは変換できない)。
- 開いた定跡の実装 (JavaScript 版 / WebAssembly 版) は開いた時点で決まり、閉じるまで変わらない。

## 移行の手順

1. SBK 形式の WebAssembly 版と基盤 (ビルド・CI・ライセンス表示・ベンチマーク)
2. やねうら王形式 → YBB 形式 → Apery 形式の WebAssembly 版。実装済みの形式の間から変換にも対応する。
   - やねうら王形式の On-the-fly モード
   - やねうら王形式の in-memory モード、SBK 形式とやねうら王形式の間の変換
   - YBB 形式 (常に On-the-fly モード)、SBK 形式・やねうら王形式との間の変換
   - Apery 形式 (常に On-the-fly モード)、他の形式から Apery 形式への変換
3. On-the-fly モードで開いているファイルへの上書き保存 ← 完了
4. JavaScript 版・On-the-fly 閾値の設定・JavaScript 版専用のテストの削除

手順 3 が完了するまでは、WebAssembly 版を既定値としたままリリースしない。

## 設定

アプリ設定 `bookBackend` (`"wasm"` | `"js"`、既定値は `"wasm"`) で実装を選ぶ。
設定画面の「定跡」タブにある「定跡の処理方式」で変更できる。

- WebAssembly 版を選んでいる場合、SBK 形式・YBB 形式・Apery 形式の On-the-fly 閾値は使われない (設定画面では無効表示になる)。
  やねうら王形式の On-the-fly 閾値は WebAssembly 版でも使い、JavaScript 版を削除した後も残す。
- WebAssembly モジュールの初期化に失敗した場合は、ログを出力して JavaScript 版を使う。

## 構成

```
wasm/                              Rust の Cargo ワークスペース (外部の依存クレート無し)
  Cargo.toml                         ワークスペースの定義とリリースビルドの設定
  rust-toolchain.toml                ツールチェーンのバージョンを固定する
  licenses/rust-standard-library.html  Rust 標準ライブラリのライセンス表示 (生成物)
wasm/shogi/                        WebAssembly モジュールが共有する局面と指し手 (shogihome-shogi)
  src/board.rs                       局面と SFEN (tsshogi と同じ規則)
  src/moves.rs                       指し手 (USI・doMove/undoMove)
wasm/book/                         定跡のモジュール (shogihome-book)
  src/moves.rs                       SBK の 32bit 表現 (shogihome-shogi の moves も再エクスポートする)
  src/packed.rs                      Packed SFEN (packed_sfen.ts と同じ規則)
  src/proto.rs                       SBK (Protocol Buffers) の読み書き
  src/entry.rs                       定跡のエントリーと統合処理 (mergeBookEntries)
  src/sbk.rs                         SBK 形式の処理
  src/yane.rs                        やねうら王形式の処理
  src/ybb.rs                         YBB 形式の処理
  src/apery.rs                       Apery 形式の処理 (局面のハッシュ値を含む)
  src/apery_zobrist.rs               Apery 形式のハッシュ値の乱数表 (apery_zobrist.ts と同じ値)
  src/codec.rs                       JavaScript との受け渡し形式
  src/lib.rs                         エクスポートする関数

scripts/build-wasm.mjs             ビルドして *.wasm とライセンス表示を生成する
scripts/copy-wasm.mjs              *.wasm を Electron 版の出力先にコピーする (electron:compile の中で実行)
src/background/book/wasm/
  book.wasm                          ビルド成果物。生成物だが commit する
  codec.ts                           JavaScript との受け渡し形式
  instance.ts                        インスタンスの生成・異常終了の検出など、形式ごとのラッパーの共通部分
  sbk.ts                             SBK 形式
  yaneuraou.ts                       やねうら王形式
  ybb.ts                             YBB 形式
  apery.ts                           Apery 形式
```

## ビルド

```bash
npm run build:wasm
```

`wasm/` のソースやツールチェーンを変更した場合は、このコマンドで
`src/background/book/wasm/book.wasm` とライセンス表示を更新して一緒に commit する。
通常のビルド (`npm run build` や `npm run electron:build`) では Rust のツールチェーンは不要。

`npm run build:wasm:verify` は、ビルド結果が commit 済みの `book.wasm` とライセンス表示に
バイト単位で一致するかを検証する。CI (`.github/workflows/test.yml` の `wasm`) では、
`wasm` で `rustup toolchain install` と `cargo test --workspace --locked` を実行した後にこのコマンドを実行する。

## 実行時の読み込み

`book.wasm` は実行時にファイルから読み込む。パスは `src/background/proc/env.ts` の `getBookWasmPath` で解決する。

| 環境                                                     | 実行するコード                                           | `book.wasm` の場所                        |
| -------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------- |
| 本番 (`electron:build`)                                  | webpack でまとめた `dist/packed/background.js` (asar 内) | `app.asar/dist/packed/book.wasm`          |
| 開発 (`electron:serve`)・プレビュー (`electron:preview`) | tsc の出力 (`dist/src`)                                  | `dist/src/background/book/wasm/book.wasm` |
| 単体テスト                                               | ソース (`src`)                                           | `src/background/book/wasm/book.wasm`      |

tsc は `.wasm` を出力先にコピーしないため、`electron:compile`・`electron:compile:serve` の中で
`scripts/copy-wasm.mjs` が `dist/src` と `dist/packed` にコピーする。
本番では asar に含めるため、asar の整合性検証の対象になる。

## ライセンス表示

WebAssembly モジュールには Rust 標準ライブラリ (`core`・`alloc`・`std` と、その依存の
`compiler_builtins`・`dlmalloc` など) のコードが含まれる。そのライセンス表示として、
ツールチェーンに同梱されている `share/doc/rust/COPYRIGHT-library.html` を
`npm run build:wasm` が `wasm/licenses/rust-standard-library.html` に複製する。

npm の依存から生成するライセンス一覧 (`docs/third-party-licenses`) とは統合しない (Web 版では使わないため)。
配布物には electron-builder の `extraResources` で `resources/licenses/rust-standard-library.html` として入れる
(インストール後のアプリのディレクトリに展開される)。メニュー「ヘルプ」→「ライセンス」→「Rust Standard Library」から開く
(specs/third-party-licenses.md)。

## SBK 形式

JavaScript 版の On-the-fly モード (`src/background/book/sbk.ts` の `loadSbkBookOnTheFly`・
`searchSbkBookEntryOnTheFly`・`storeSbkBookOnTheFly`) と同じ結果になるように移植している。

- 開く: 元のファイルを WebAssembly のメモリに直接読み込み (JavaScript 側でのコピーは無い)、
  局面をたどって Packed SFEN の索引を作る。同じ局面の State の順序が一致するよう、整列の方法も同じにしている。
- 検索: Packed SFEN の索引を二分探索する。SFEN の解析規則は `packed_sfen.ts` と同じ。
- 保存: 編集内容を元のファイルに統合して書き出す。変更の無い State は BoardKey と HandKey を取り除いて再エンコードする
  (`sbk_state_copy.ts` によるバイト単位のコピーと同じ結果になる)。

既知の相違点:

- SBK の指し手の駒番号やマスが不正な場合、JavaScript 版は不正なオブジェクトを作るが、
  WebAssembly 版はその指し手を無視する。正常なファイルでは発生しない。
- 文字列に孤立したサロゲートが含まれる場合、受け渡しの際に U+FFFD に置き換えられる。
- 開ける SBK ファイルの大きさは 1 GiB まで (後述)。
- 元のファイルが無い場合 (新規作成・変換)、先頭の State には必ず Position を書き出す。
  読み込む時に Position が無い先頭の State は平手初期局面とみなされるため、平手初期局面以外の局面になる場合に必要になる。
  (JavaScript 版の On-the-fly モードは元のファイルがある場合にのみ使われるため、この場合を扱わない)

どちらの実装も、新しい局面だけで閉じた循環 (ルート局面や元の SBK の局面から指し手をたどって到達できない局面) は、
その中で最初の局面をルート局面として Position を書き出す。

## やねうら王形式

JavaScript 版 (`src/background/book/yaneuraou.ts`) と同じ結果になるように移植している。
数値の解析と書式 (`parseInt`・`toFixed(0)`)、文字列の比較 (UTF-16 のコード単位の順)、
改行の扱い (`readline` と同じく LF・CRLF・CR) も JavaScript と同じ規則にしている。

### On-the-fly モード

`validateBookPositionOrdering`・`searchYaneuraOuBookMovesOnTheFly`・`mergeYaneuraOuBook` に相当する。

- 開く: 先頭の 1 万局面が整列されているかを検査する。ファイルの内容はメモリに読み込まない。
- 検索: ファイル上で二分探索し、局面の行から次の局面の行までを読む。
- 保存: 元のファイルを先頭から読みながら編集内容を統合して書き出す。
  JavaScript 版と同じく、整列の検査はしない。
- ファイルの読み込みは、WebAssembly 側から JavaScript の関数 `env.book_read` を呼び出して行う
  (`fs.readSync` による同期的な読み込み)。読み込みに失敗した場合は、その原因のエラーを投げる。
  ファイルは定跡を閉じる時に閉じる。

開けるファイルの大きさに上限は無い (内容をメモリに読み込まないため)。

### in-memory モード

`loadYaneuraOuBook`・`storeYaneuraOuBook` に相当する。

- 開く: ファイル全体を WebAssembly のメモリに読み込み、局面 (手数を 1 にした SFEN) の索引を作る。
  局面順に整列されていないファイルも開ける。同じ局面が複数ある場合は手数の小さいもの
  (同じ場合は先に現れたもの) を使う。ヘッダーが不正な場合は開く時にエラーになる。
- 検索: 索引を二分探索し、その局面の行を解析する。
- 編集: 編集する局面のエントリーを元のファイルから複製して `entries` に保持し、それを変更する
  (`index.ts` の `retrieveEntry`)。JavaScript 版の in-memory モードはエントリーを直接変更するため、
  棋譜の取り込み (指し手の並べ替えや評価値の選び方) を含めて同じ結果になる。
- 保存: 全ての局面に編集内容を統合し、局面順に書き出す。元のファイルを読まないため、開いているファイルに上書きできる。
  保存した後は保存先のファイルを開いているものとして扱う (JavaScript 版と同じ)。

開けるファイルの大きさは 1 GiB まで (On-the-fly 閾値の上限 512 MB より大きいため、通常は問題にならない)。

既知の相違点 (両方のモード):

- JavaScript 版は、局面の行が無い指し手の行をログに出力するが、WebAssembly 版は出力しない (どちらも無視する)。
- 不正な UTF-8 のバイト列が読み込みの単位の境界をまたぐ場合、U+FFFD への置き換え方が異なる場合がある。
  正常なファイルでは発生しない。

## YBB 形式

JavaScript 版の On-the-fly モード (`src/background/book/ybb.ts` の `searchYbbBookMovesOnTheFly`・
`mergeYbbBook`・`loadYbbBookFull`) と同じ結果になるように移植している。YBB 形式は常に局面順に整列されているため、
in-memory モードは持たない。

- 開く: ヘッダーだけを読む。ファイルの内容はメモリに読み込まない。
- 検索: ファイル上の索引を二分探索する。
- 保存: 元のファイルを先頭から読みながら編集内容を統合して書き出す。JavaScript 版はファイルの位置を指定して
  索引と指し手を交互に書き込むが、WebAssembly 版は先頭から順に書き出す (索引を書き出した後に指し手を書き出す)。
  結果のバイト列は同じになる。
- 棋譜の取り込み: 取り込んだ指し手は、元のファイルとの差分 (`BookEntry` の `type: "patch"`) として保持する。
  評価値が無い指し手に既定値の 0 を入れると、統合する時に元のファイルの評価値を 0 で上書きしてしまうため、
  差分には既定値を入れず、読み出す時と書き出す時に補う (Apery 形式も同じ)。
  取り込む評価値の読みの深さは、取り込む時には差分の中だけで比べ、元のファイルの指し手とは統合する時
  (`mergeBookEntries`・`merge_entries`) に比べる (他の形式の On-the-fly モードも同じ)。取り込む時に指し手ごとに
  元のファイルを検索すると、大量の棋譜の取り込みに時間がかかるため。
  指し手を出現回数の多い順に並べ替える処理も、同じ理由で、元のファイルの指し手を含めた並べ替えは統合する時に行う
  (他の形式の On-the-fly モードも同じ)。YBB 形式の元のファイルの指し手は出現回数が無いため 0 回とみなす。
  Apery 形式には読みの深さが無いため、差分だけで保持し、読み出す時と書き出す時に取り除く。
- 数値の書き込みは JavaScript 版と同じ規則にする。評価値・探索深さ (`Buffer` の書き込み) は範囲外の場合にエラーにし、
  範囲内の小数は切り捨てる。手数・指し手の数 (`DataView` の書き込み) は 65536 で割った余りにする。
  ただし、JavaScript 版は書き出しの途中でエラーになり書きかけのファイルが残るのに対し、
  WebAssembly 版は書き出し始める前に全ての値を検査してエラーにする。
- ファイルの読み込みはやねうら王形式の On-the-fly モードと同じく `env.book_read` で行う。
  索引や指し手を順に読む場合は大きな単位でまとめて読む (JavaScript 版はレコードごとに読むため遅い)。

開けるファイルの大きさに上限は無い (内容をメモリに読み込まないため)。

## Apery 形式

JavaScript 版の On-the-fly モード (`src/background/book/apery.ts` の `searchAperyBookMovesOnTheFly`・
`mergeAperyBook`) と、局面のハッシュ値 (`apery_zobrist.ts` の `hash`) を移植している。

- 開く: ファイルの内容は読まない (JavaScript 版と同じく、整列されているかは検査しない)。
- 検索: SFEN からハッシュ値を計算し、ファイル上で二分探索する。
- 保存: 元のファイルを先頭から読みながら編集内容を統合して書き出す。編集内容のキーはハッシュ値で、
  受け渡しでは 10 進数の文字列にする。回数・評価値の書き込みの規則は JavaScript 版と同じ (範囲外の場合はエラー) だが、
  YBB 形式と同じく書き出し始める前に全ての値を検査する (元のファイルの局面に統合する編集内容は、
  元のファイルを検索して統合した後の値を検査する)。
- ハッシュ値の乱数表は `apery_zobrist.ts` から一度だけ変換した (値は Apery 形式の定義で、変わることはない)。
  両者の一致は、Rust 側のハッシュ値のテストと `apery_wasm_equivalence.spec.ts` (新旧の検索・変換結果の比較) で確かめる。
  JavaScript 版を削除する際は、`index.ts` が使う `apery_zobrist.ts` の `hash` を WebAssembly 側の関数に置き換えて削除する。

既知の相違点:

- JavaScript 版の保存は、ハッシュ値が 0 の局面を書き出さない (最後に書き出したパッチのキーを 0 で初期化しているため)。
  WebAssembly 版は書き出す。実際の定跡でハッシュ値が 0 になることはまず無い。

## 上書き保存

WebAssembly 版では、On-the-fly モードで開いているファイルにも上書き保存できる (全ての形式)。
JavaScript 版は従来どおり上書き保存できない (`cannotOverwriteOnTheFlyBook`)。
in-memory モードは元のファイルを読まないため、従来どおり直接上書きする。

保存先が開いているファイルかどうかは、OS の機能で正規化したパスで比べる (`index.ts` の `isSameFile`)。
Windows と macOS では、大文字と小文字だけが違うパスも同じファイルとして扱う必要があるため。

On-the-fly モードでは元のファイルを読みながら書き出すため、次の手順で置き換える (`index.ts` の `overwriteWasmBook`)。

1. 元のファイルと同じフォルダーの一時ファイル (`.<ファイル名>.<乱数>.tmp`) に書き出す。
   書き出し中に他のユーザーから読めないように、一時ファイルは所有者だけが読み書きできる権限 (0600) で作る。
   シンボリックリンクを含むパスの場合は、リンク先のファイルと同じフォルダーに作る。
2. 一時ファイルを閉じ、元のファイルの権限を引き継ぐ。権限を変更できないファイルシステムでは、0600 のまま置き換える。
3. 元のファイルを閉じ (Windows では開いているファイルを置き換えられない場合があるため)、一時ファイルを元のファイルの名前に変更して置き換える。
4. 保存したファイルを開き直し、編集内容を消去する (保存したファイルに含まれるため)。

失敗した場合、アプリが作った一時ファイルは削除する (ユーザーが選んだファイルではないため)。

| 失敗した段階               | 動作                                                                                                                                                |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 書き出し                   | 元のファイルは変更されず、定跡も開いたまま (編集内容も残る)。異常終了の場合は定跡を閉じ、読み込んでいたファイルは変更されていないことを伝える       |
| 置き換え                   | 元のファイルは変更されていないので開き直す (編集内容も残る)。開き直せない場合は定跡を閉じ、そのことを伝える (`bookFileCouldNotBeReopenedAndClosed`) |
| 保存したファイルを開き直す | 保存は完了しているが、定跡を閉じ、そのことを伝える (`bookFileWasSavedButCouldNotBeReopenedAndClosed`)                                               |

既知の制限: 置き換えによってファイルが新しくなるため、ハードリンクは切れ、所有者は保存したユーザーになる。

## 形式間の変換

WebAssembly 版で開いた定跡は、SBK 形式・やねうら王形式・YBB 形式の間で変換できる。変換は元の定跡の
WebAssembly のインスタンスの中で行う (JavaScript 側には全ての局面を持たない)。

- YBB 形式 → 他の形式: 全ての局面 (`loadYbbBookFull` と同じく指し手のある局面) に編集内容を統合する。
- 他の形式 → YBB 形式: 全ての局面に編集内容を統合し、`storeYbbBook` と同じ方法で書き出す。
  JavaScript 版とバイト単位で同じ結果になる。

- SBK 形式 → やねうら王形式: 全ての局面 (`loadSbkBook` と同じく、ルート局面から指し手をたどった結果) に
  編集内容を統合し、局面順に書き出す。JavaScript 版とバイト単位で同じ結果になる。
- やねうら王形式 → 他の形式: On-the-fly モードでもファイル全体を WebAssembly のメモリに読み込むため、
  変換できるファイルの大きさは in-memory モードと同じく 1 GiB までとする。
  これを超える場合は、保存先のファイルを作る前にエラーにする (`bookFileTooLargeToConvert`)。
- やねうら王形式 → SBK 形式: 全ての局面 (On-the-fly モードではファイル全体を読み込む) に編集内容を統合し、
  空の SBK に追加した結果を書き出す (SBK 形式の保存と同じ書き出し方)。JavaScript 版は in-memory モードの
  SBK 形式の書き出し方を使うため、State の ID や順序が異なる。どちらも読み込んだ内容は同じになる。
- YBB 形式 → やねうら王形式も JavaScript 版とバイト単位で同じ結果になる。YBB 形式 → SBK 形式は
  やねうら王形式 → SBK 形式と同じく、読み込んだ内容が同じになる。
- 他の形式 → Apery 形式: 全ての局面に編集内容を統合し、局面のハッシュ値をキーとして `storeAperyBook` と同じ方法で書き出す。
  JavaScript 版とバイト単位で同じ結果になる。
- Apery 形式 → 他の形式: JavaScript 版と同じく変換できない (局面を復元できないため)。

## 開けるファイルの大きさと異常終了

以下は SBK 形式について。WebAssembly (wasm32) のメモリは 4 GiB までで、ファイルの内容に加えて局面ごとに索引が必要になる
(開く処理の途中では 1 局面あたり 70 バイト強)。限界まで攻めることはせず、現実的なファイル
(1 局面あたり 50〜90 バイト程度) を余裕を持って開ける 1 GiB を上限とする。
これを超えるファイルは、開く前に「大きすぎるため開けない」というエラーにする。

それでもメモリが不足したり、不具合でトラップが発生したりした場合 (WebAssembly モジュールの異常終了)、
異常終了したインスタンスは以後使わない。エラーの種類を細かく出し分けるのではなく、
何が失われたかを利用者に伝えることを重視する。

| 異常終了した場面 | 動作と利用者に伝える内容                                                                                                                                                                                                                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 開く処理         | 開いていた定跡はそのまま残ることを伝える。JavaScript 版に切り替えると開ける場合があることも伝える                                                                                                                                                                                                                   |
| 検索             | 定跡を閉じ (空の定跡に置き換え)、保存していない変更が失われたこと (変更があった場合)・読み込んでいた定跡ファイルは変更されていないことを伝える                                                                                                                                                                      |
| 保存             | 検索の場合に加えて、保存先のファイルが途中までしか書き込まれていない可能性があることを伝える。保存先が読み込んでいたファイルの場合、in-memory モードではファイルが変更されていないとは伝えない。On-the-fly モードでは一時ファイルに書き出すため、保存先が途中までとは伝えず、ファイルが変更されていないことを伝える |

異常終了した場合の動作はやねうら王形式も同じ (元のファイルも閉じる)。
定跡を閉じるため、以後の検索でエラーが続くことは無い。異常終了は `BookWasmCrashError` で表し、
`src/background/book/index.ts` の `handleWasmCrash` で処理する。

## テスト

JavaScript 版の廃止に備えて、テストを次の 4 種類に分けている。

| 種類                       | ファイル                                                                                                                                                                                 | JavaScript 版を廃止するとき   |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| ① 共通の振る舞い           | `sbk_backends.spec.ts`、`yane_backends.spec.ts` (両方のモード)、`ybb_backends.spec.ts`、`apery_backends.spec.ts`                                                                         | `backends` から `"js"` を外す |
| ② 期待出力の固定           | `sbk_wasm_golden.spec.ts`、`yane_wasm_golden.spec.ts`、`ybb_wasm_golden.spec.ts`、`apery_wasm_golden.spec.ts` (期待値は `testdata/book/wasm/`)                                           | そのまま残す                  |
| ② WebAssembly 版固有の動作 | `sbk_wasm_crash.spec.ts` (大きさの上限・異常終了)、`yane_wasm.spec.ts`・`ybb_wasm.spec.ts`・`apery_wasm.spec.ts` (ファイルの扱い・異常終了)、`wasm_overwrite.spec.ts` (上書き保存の失敗) | そのまま残す                  |
| ③ 新旧の一致               | `sbk_wasm_equivalence.spec.ts`、`yane_wasm_equivalence.spec.ts`、`ybb_wasm_equivalence.spec.ts`、`apery_wasm_equivalence.spec.ts`                                                        | 削除する                      |
| ④ JavaScript 版のみ        | `index.spec.ts` の `[js]` のテスト、`sbk.spec.ts`・`yaneuraou.spec.ts`・`ybb.spec.ts` など                                                                                               | 削除する                      |

②の期待値ファイルは、③で JavaScript 版 (On-the-fly モード) の出力と一致することを確かめた入力と操作で作っている。
意図して出力を変更した場合は `UPDATE_GOLDEN=1` を付けて実行すると更新できる。

## ベンチマーク

`src/tests/background/book/onthefly.bench.ts` で、4 形式の On-the-fly モードの
開く・検索・保存 (統合)・変換の時間を測る。WebAssembly 版が実装済みの形式は両方の実装で測る。

```bash
BOOK_BENCH_POSITIONS=200000 npx vitest bench --run --reporter=verbose src/tests/background/book/onthefly.bench.ts
```

## 関数

インスタンスごとに 1 冊の定跡を保持する。`sbk.ts`・`yaneuraou.ts`・`ybb.ts`・`apery.ts` は定跡ごとにインスタンスを作り、
参照されなくなると GC によってメモリが解放される。

インポートする関数:

| 関数                           | 説明                                                                                                        |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `env.book_read(pos, ptr, len)` | 元のファイルの pos から最大 len バイトを ptr に読み込み、バイト数を返す (失敗した場合は -1)。例外は投げない |

エクスポートする関数:

| 関数                                                                                                        | 説明                                                                                          |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `book_alloc(len)` / `book_free(ptr, len)`                                                                   | 引数を書き込む領域の確保と解放                                                                |
| `book_result_ptr()` / `book_result_len()`                                                                   | 直前の呼び出しの結果                                                                          |
| `book_error_ptr()` / `book_error_len()`                                                                     | 直前に失敗した呼び出しのエラーメッセージ                                                      |
| `sbk_open(ptr, len)`                                                                                        | SBK を開く (領域の所有権は WebAssembly 側に移る)。結果は作者・説明・State の数                |
| `sbk_create()`                                                                                              | 元のファイルが無い空の定跡を作る                                                              |
| `sbk_search(ptr, len)`                                                                                      | 元のファイルから局面を検索する (1: 見つかった, 0: 無い, -1: 失敗)                             |
| `sbk_save_begin(ptr, len)`                                                                                  | 編集内容を渡して書き出しを開始し、State の総数を返す                                          |
| `sbk_save_next(max)`                                                                                        | 最大 max 件の State を書き出し、件数を返す (0 になるまで繰り返す)                             |
| `yane_open(size)`                                                                                           | やねうら王形式を On-the-fly モードで開く (1: 整列されている, 0: 整列されていない, -1: 失敗)   |
| `yane_load(ptr, len)`                                                                                       | やねうら王形式を in-memory モードで開く (領域の所有権は WebAssembly 側に移る)。局面の数を返す |
| `yane_create()`                                                                                             | 元のファイルが無い空のやねうら王形式の定跡を作る (in-memory モード)                           |
| `yane_search(ptr, len)`                                                                                     | 元のファイルから局面を検索する (1: 見つかった, 0: 無い, -1: 失敗)                             |
| `yane_save_begin(ptr, len)`                                                                                 | 編集内容を渡して書き出しを開始する                                                            |
| `yane_save_next(max)`                                                                                       | 約 max バイト以上を書き出す (1: 続きがある, 0: 完了, -1: 失敗)                                |
| `yane_save_progress()`                                                                                      | 書き出しの進捗 (0〜1)                                                                         |
| `yane_export_sbk_begin(ptr, len)`                                                                           | やねうら王形式から SBK 形式への変換を開始し、State の総数を返す (続きは `sbk_save_next`)      |
| `sbk_export_yane_begin(ptr, len)`                                                                           | SBK 形式からやねうら王形式への変換を開始する (続きは `yane_save_next`)                        |
| `ybb_open()`                                                                                                | YBB 形式を開く (ヘッダーだけを読む)                                                           |
| `ybb_create()`                                                                                              | 元のファイルが無い空の YBB 形式の定跡を作る                                                   |
| `ybb_search(ptr, len)`                                                                                      | 元のファイルから局面を検索する (1: 見つかった, 0: 無い, -1: 失敗)                             |
| `ybb_save_begin(ptr, len)`                                                                                  | 編集内容を渡して書き出しを開始する                                                            |
| `ybb_save_next(max)`                                                                                        | 約 max バイト以上を書き出す (1: 続きがある, 0: 完了, -1: 失敗)                                |
| `ybb_save_progress()`                                                                                       | 書き出しの進捗 (0〜1)                                                                         |
| `ybb_export_yane_begin(ptr, len)`・`ybb_export_sbk_begin(ptr, len)`                                         | YBB 形式から他の形式への変換を開始する (続きはそれぞれ `yane_save_next`・`sbk_save_next`)     |
| `yane_export_ybb_begin(ptr, len)`・`sbk_export_ybb_begin(ptr, len)`                                         | 他の形式から YBB 形式への変換を開始する (続きは `ybb_save_next`)                              |
| `apery_open(size)`・`apery_create()`                                                                        | Apery 形式を開く (ファイルの内容は読まない)・空の定跡を作る                                   |
| `apery_search(ptr, len)`                                                                                    | SFEN からハッシュ値を計算して元のファイルから検索する (1: 見つかった, 0: 無い, -1: 失敗)      |
| `apery_save_begin(ptr, len)`・`apery_save_next(max)`・`apery_save_progress()`                               | 書き出し (YBB 形式と同じ形式)                                                                 |
| `yane_export_apery_begin(ptr, len)`・`sbk_export_apery_begin(ptr, len)`・`ybb_export_apery_begin(ptr, len)` | 他の形式から Apery 形式への変換を開始する (続きは `apery_save_next`)                          |

## 受け渡し形式

数値はリトルエンディアン。文字列は `u32` のバイト数に続く UTF-8。`[ ]` はフラグが立っている場合のみ存在する。

エントリー:

```
u8      flags (1: patch, 2: minPly, 4: comment, 8: games, 16: wonBlack, 32: wonWhite, 64: sbkEvals)
[f64]   minPly
[str]   comment
[f64]   games
[f64]   wonBlack
[f64]   wonWhite
u32     指し手の数
指し手 × 指し手の数:
  str     usi
  u8      flags (1: usi2, 2: score, 4: depth, 8: count, 16: comment, 32: sbkEval, 64: sbkId)
  [str]   usi2
  [f64]   score
  [f64]   depth
  [f64]   count
  [str]   comment
  [f64]   sbkEval
  [f64]   sbkId
[u32]   評価の数 (flags に 64 がある場合)
評価 × 評価の数:
  f64     EvaluationValue
  f64     Depth
  f64     SelDepth
  i64     Nodes
  u8      flags (1: Variation, 2: EngineName)
  [str]   Variation
  [str]   EngineName
```

`sbk_save_begin`・`yane_save_begin`・`ybb_save_begin` と変換を開始する関数 (`*_export_*_begin`) の入力は `[u32 エントリーの数, (str キー, エントリー) × エントリーの数]` (挿入順)。
