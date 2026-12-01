// 棋譜インデクスで扱う相対パス。
//
// 相対パスは OS によらず "/" で区切って保持する (ファイル名に "/" は使えないため曖昧にならない)。
// 並び順は「ディレクトリ (構成要素ごとに比べる) → ファイル名」とする。この順に並べると、
// 同じディレクトリのファイルが連続し、ディレクトリは深さ優先 (行きがけ順・名前順) に並ぶため、
// ディレクトリを深さ優先にたどりながら、インデクスと順に突き合わせることができる。
// 文字列は正規化せず、大文字小文字も変換せずに UTF-16 のコード単位の順で比べる
// (specs/record-index.md の「突き合わせ」)。

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 相対パスのディレクトリ部分 (ルート直下は "") */
export function dirOf(relPath: string): string {
  const i = relPath.lastIndexOf("/");
  return i < 0 ? "" : relPath.slice(0, i);
}

export function baseOf(relPath: string): string {
  return relPath.slice(relPath.lastIndexOf("/") + 1);
}

export function joinRelPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** ディレクトリの相対パスを、構成要素ごとに比べる (祖先は子孫より前)。 */
export function compareDirs(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  if (a === "") {
    return -1;
  }
  if (b === "") {
    return 1;
  }
  const as = a.split("/");
  const bs = b.split("/");
  const n = Math.min(as.length, bs.length);
  for (let i = 0; i < n; i++) {
    const c = compareStrings(as[i], bs[i]);
    if (c !== 0) {
      return c;
    }
  }
  return as.length - bs.length;
}

/** ファイルの相対パスを「ディレクトリ → ファイル名」の順に比べる。 */
export function comparePaths(a: string, b: string): number {
  return compareDirs(dirOf(a), dirOf(b)) || compareStrings(baseOf(a), baseOf(b));
}
