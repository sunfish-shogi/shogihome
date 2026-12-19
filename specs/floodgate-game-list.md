# Floodgate 対局リスト

「Web から棋譜を読み込む」ダイアログ (`LoadRemoteFileDialog.vue`) の Floodgate タブの仕様。

## 取得の流れ

1. ShogiHome の github.io にある `floodgate/resources.json`（リポジトリの `docs/floodgate/resources.json`）を取得する。
2. `v2.playingGameList` の URL から対局中の棋譜の一覧 (`playing.txt`) を取得する。
3. 一覧の各行を解析してリスト表示する。棋譜ファイルにアクセスするのはユーザーが「開く」を押したときだけ。

Floodgate へのリクエスト先はすべて `resources.json` で決まるため、github.io 側を書き換えればリリース済みのバージョンでも
リクエストを止めたり URL を変えたりできる。`v2` を削除するか、`playingGameList` / `recordBaseURL` のどちらかを
空にすると、そのバージョンは Floodgate にリクエストを送らずに空のリストを表示する。

### resources.json

```json
{
  "playingGameList": "...",
  "gameHistory": "...",
  "players": "...",
  "v2": {
    "playingGameList": "https://wdoor.c.u-tokyo.ac.jp/shogi/x/playing.txt",
    "recordBaseURL": "https://wdoor.c.u-tokyo.ac.jp/shogi/"
  }
}
```

- トップレベルの `playingGameList` / `gameHistory` / `players` は旧形式の対局リストを読む旧バージョン用。
  旧形式は廃止されたので、いずれも空のファイルを指している。
- `v2.playingGameList`: `playing.txt` の URL。
- `v2.recordBaseURL`: `playing.txt` 内の相対パスを解決するときの基準 URL。

## playing.txt の形式

```
./x/2026/12/19/wdoor+floodgate-300-10F+taiyo_unajyu-f+alpha_version2+20261219193009.csa 182
```

- 1 行が 1 対局。空白区切り。
- 1 カラム目: `recordBaseURL` からの相対パスで表した棋譜 (CSA ファイル) の場所。
- 2 カラム目: 現在の手数。
- 3 カラム目以降: 将来追加されるかもしれない。現時点では無視する。
- ファイル名（拡張子を除く）は `wdoor+<対局ルール>+<先手>+<後手>+<開始時刻 YYYYMMDDhhmmss (JST)>`。
  対局者名・対局ルール・開始時刻はファイル名から取り出す。
- 解析できない行は読み飛ばす。

## 表示

- 開始時刻が新しい順に並べる。
- 対局者名で絞り込める（部分一致、大文字小文字を区別しない）。
- レーティングと過去の棋譜は、取得方法が公開されていないので今のところ扱わない。
