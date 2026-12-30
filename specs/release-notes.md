# ShogiHome Release Note 作成ガイド

[GitHub Releases](https://github.com/sunfish-shogi/shogihome/releases) では、利用者が前のバージョンからの変更点と、更新時に必要な操作を把握できるように書く。

## タイトルと本文の構成

[リリース用ワークフロー](../.github/workflows/release.yml) が `ShogiHome <タグ名>`（例：`ShogiHome v1.30.0`）というタイトルで下書きを作成する。本文は `## What's Changed` で始め、変更点を箇条書きにし、末尾に `**Full Changelog**` と比較 URL を置く。

| 種別           | 掲載する内容                                                               | 比較元タグ                                     |
| -------------- | -------------------------------------------------------------------------- | ---------------------------------------------- |
| マイナー正式版 | 先行版で紹介した内容も含め、新機能を先頭に変更点を分類する                 | 前のマイナー系列の正式版                       |
| パッチ版       | 修正点を直接列挙する                                                       | 同じ系列の一つ前の正式版                       |
| alpha・beta 版 | 累積の変更点か、直前の先行版からの差分を掲載する。項目が多い場合は分類する | 累積なら基準となる正式版、差分なら直前の先行版 |

比較元は、今回紹介する変更の範囲に合わせて選ぶ。たとえば、[v1.30.0-beta.0] と [v1.30.0] はどちらも v1.29.1 からの累積、[v1.30.0-beta.2] は v1.30.0-beta.1 からの差分に当たる。

## 変更点の書き方

- **見出し**は「新機能」「改善」「不具合修正」「その他」から必要なものを選ぶ。画面に関する変更が多い場合は「表示」などの見出しにまとめる。
- **説明**は原則として日本語で、1 項目につき 1 つの変更を短く書く。「局面図をクリップボードにコピーする機能」のように対象と操作を明示し、末尾に句点を付けない。画面上の項目名は「本譜へ戻る」のようにかぎ括弧で囲む。
- **不具合修正**には発生条件と症状を含める。たとえば「ローカル対局で入玉宣言ミスを負けと判定しない場合がある不具合を修正」と書く（[v1.28.0]）。
- **作者と PR** は説明の後に `by @作者 in PRのURL` の形式で記載する。同じ変更に複数の PR がある場合は、URL または `#1921 #1927` のような番号を空白で並べる。パッチ版では作者を省いて PR へのリンクだけを添えてもよい（[v1.29.1]）。
- **注釈**は、既定値の変更や移行手順など、利用者に補足が必要な場合に使う。項目に `**(注釈1)**` を付け、同じ節の箇条書きの下に `**注釈1.**` で始まる段落を置く。変更後の動作や必要な操作を「です・ます」調で説明する（[v1.31.0-alpha.0]）。

### 外部の翻訳協力者がいる場合

**リリースの種別や変更件数にかかわらず、専用の見出し `### 翻訳` を設ける。** ほかの変更点を直接列挙する場合も、Full Changelog の直前にこの節を置く。対象言語と協力者の GitHub ユーザー名を明記し、該当する PR があればリンクを添える。英語の PR タイトルも使用できる（[v1.27.0]）。

## 本文テンプレート

`{...}` を実際の値に置き換え、該当しない節は削除する。比較元と今回のタグには先頭の `v` を含める。

### 変更点を分類する場合

```markdown
## What's Changed

### 新機能

- {対象}に{機能名}を追加 by @{作者} in https://github.com/sunfish-shogi/shogihome/pull/{PR番号}

### 改善

- {画面名}の{改善点}を改善 by @{作者} in https://github.com/sunfish-shogi/shogihome/pull/{PR番号}

### 不具合修正

- {操作}したときに{症状が起きる}問題を修正 by @{作者} in https://github.com/sunfish-shogi/shogihome/pull/{PR番号}

### 翻訳

- {言語名}の翻訳を更新 by @{翻訳協力者} in https://github.com/sunfish-shogi/shogihome/pull/{PR番号}

**Full Changelog**: https://github.com/sunfish-shogi/shogihome/compare/{比較元タグ}...{今回のタグ}
```

### 少数の変更を直接列挙する場合

```markdown
## What's Changed

- {変更内容} #{PR番号}

### 翻訳

- {言語名}の翻訳を更新 by @{翻訳協力者} in https://github.com/sunfish-shogi/shogihome/pull/{PR番号}

**Full Changelog**: https://github.com/sunfish-shogi/shogihome/compare/{比較元タグ}...{今回のタグ}
```

## 公開前の確認

- [ ] タイトルと比較 URL の終点が今回のタグと一致し、比較元からの変更を本文に反映したか。
- [ ] 同じ変更の重複を整理し、作者、PR 番号、リンク先を照合したか。
- [ ] 外部の翻訳協力者がいる場合、専用の「翻訳」節に対象言語と協力者全員を記載したか。
- [ ] 既定値の変更や移行があれば、利用者に必要な操作を説明したか。
- [ ] GitHub のプレビューで見出し、箇条書き、注釈、比較リンクを確認し、仮の文言をすべて置き換えたか。

[v1.27.0]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.27.0
[v1.28.0]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.28.0
[v1.29.1]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.29.1
[v1.30.0-beta.0]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.30.0-beta.0
[v1.30.0-beta.2]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.30.0-beta.2
[v1.30.0]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.30.0
[v1.31.0-alpha.0]: https://github.com/sunfish-shogi/shogihome/releases/tag/v1.31.0-alpha.0
