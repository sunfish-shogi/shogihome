import { floodgateResourcesURL } from "@/common/links/github";
import api from "@/renderer/ipc/api";

/**
 * ShogiHome の github.io に置かれた Floodgate のリソース定義。
 * Floodgate へのリクエスト先はすべてこのファイルを経由して決定するため、
 * github.io 側を書き換えることで旧バージョンを含めていつでもリクエストを停止したり URL を変更したりできる。
 *
 * トップレベルの playingGameList / gameHistory / players は旧形式の対局リストを読むバージョン向けで、
 * 現在は空のファイルを指している。
 */
type FloodgateResources = {
  v2?: {
    /** 対局中の棋譜の一覧 (playing.txt) の URL */
    playingGameList?: string;
    /** playing.txt に記載された棋譜の相対パスの基準となる URL */
    recordBaseURL?: string;
  };
};

let floodgateResources: FloodgateResources | undefined;

export type Game = {
  id: string;
  dateTime: Date;
  rule: string;
  url: string;
  blackName: string;
  whiteName: string;
  ply: number;
};

async function fetchFloodgateResources(): Promise<FloodgateResources> {
  if (floodgateResources) {
    return floodgateResources;
  }
  const response = await api.loadRemoteTextFile(floodgateResourcesURL);
  floodgateResources = JSON.parse(response) as FloodgateResources;
  return floodgateResources;
}

// wdoor+<rule>+<black>+<white>+<YYYYMMDDhhmmss>
const gameIDRegex =
  /^wdoor\+([^+/]+)\+([^+/]+)\+([^+/]+)\+([0-9]{4})([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})([0-9]{2})$/;

function parseLine(line: string, baseURL: string): Game | undefined {
  const columns = line.trim().split(/\s+/);
  if (columns.length < 2) {
    return;
  }
  const [path, plyText] = columns;
  if (!/^[0-9]+$/.test(plyText)) {
    return;
  }
  const filename = path.split("/").pop() || "";
  if (!filename.endsWith(".csa")) {
    return;
  }
  const id = filename.slice(0, -4);
  const match = gameIDRegex.exec(id);
  if (!match) {
    return;
  }
  const [, rule, blackName, whiteName, year, month, day, hour, minute, second] = match;
  const dateTime = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}+09:00`);
  if (isNaN(dateTime.getTime())) {
    return;
  }
  let url: URL;
  try {
    url = new URL(path, baseURL);
  } catch {
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return;
  }
  return {
    id,
    dateTime,
    rule,
    url: url.toString(),
    blackName,
    whiteName,
    ply: Number(plyText),
  };
}

/**
 * playing.txt の内容を解析して対局中の棋譜の一覧を返す。
 * 新しい対局が先頭になるように並べ替える。
 */
export function parsePlayingGameList(text: string, baseURL: string): Game[] {
  const games: Game[] = [];
  for (const line of text.split(/\r?\n/)) {
    const game = parseLine(line, baseURL);
    if (game) {
      games.push(game);
    }
  }
  games.sort((a, b) => b.dateTime.getTime() - a.dateTime.getTime());
  return games;
}

/**
 * 対局中の棋譜の一覧を取得する。
 * 個々の棋譜ファイルにはアクセスせず、playing.txt から得られる情報のみを使用する。
 */
export async function listPlayingGames(): Promise<Game[]> {
  const resources = await fetchFloodgateResources();
  const playingGameList = resources.v2?.playingGameList;
  const recordBaseURL = resources.v2?.recordBaseURL;
  if (!playingGameList || !recordBaseURL) {
    return [];
  }
  const text = await api.loadRemoteTextFile(playingGameList);
  return parsePlayingGameList(text, recordBaseURL);
}
