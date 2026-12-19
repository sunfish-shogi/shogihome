import fs from "node:fs";
import { listPlayingGames, parsePlayingGameList } from "@/renderer/external/floodgate";
import api, { API } from "@/renderer/ipc/api";
import { Mocked } from "vitest";

vi.mock("@/renderer/ipc/api.js");

const mockAPI = api as Mocked<API>;

const floodgateResources = fs.readFileSync("docs/floodgate/resources.json", "utf-8");
const samplePlayingGameList = fs.readFileSync("src/tests/testdata/floodgate/playing.txt", "utf-8");
const baseURL = "https://wdoor.c.u-tokyo.ac.jp/shogi/";

describe("Floodgate", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("parsePlayingGameList", () => {
    const games = parsePlayingGameList(samplePlayingGameList, baseURL);
    expect(games).toHaveLength(11);
    // 開始時刻の新しい順
    expect(games.map((game) => game.id.slice(-14))).toEqual([
      "20261219200011",
      "20261219200010",
      "20261219200009",
      "20261219200008",
      "20261219200006",
      "20261219200005",
      "20261219200004",
      "20261219200003",
      "20261219200002",
      "20261219200001",
      "20261219193009",
    ]);
    expect(games[0]).toEqual({
      id: "wdoor+floodgate-300-10F+Mimizuku_a003b+OneOH55V29+20261219200011",
      dateTime: new Date("2026-12-19T11:00:11.000Z"),
      rule: "floodgate-300-10F",
      url: "https://wdoor.c.u-tokyo.ac.jp/shogi/x/2026/12/19/wdoor+floodgate-300-10F+Mimizuku_a003b+OneOH55V29+20261219200011.csa",
      blackName: "Mimizuku_a003b",
      whiteName: "OneOH55V29",
      ply: 2,
    });
    expect(games[6]).toEqual({
      id: "wdoor+floodgate-300-10F+sailfish2+Gokaku-v2.4-b20c512-v500+20261219200004",
      dateTime: new Date("2026-12-19T11:00:04.000Z"),
      rule: "floodgate-300-10F",
      url: "https://wdoor.c.u-tokyo.ac.jp/shogi/x/2026/12/19/wdoor+floodgate-300-10F+sailfish2+Gokaku-v2.4-b20c512-v500+20261219200004.csa",
      blackName: "sailfish2",
      whiteName: "Gokaku-v2.4-b20c512-v500",
      ply: 19,
    });
    expect(games[10]).toEqual({
      id: "wdoor+floodgate-300-10F+taiyo_unajyu-f+alpha_version2+20261219193009",
      dateTime: new Date("2026-12-19T10:30:09.000Z"),
      rule: "floodgate-300-10F",
      url: "https://wdoor.c.u-tokyo.ac.jp/shogi/x/2026/12/19/wdoor+floodgate-300-10F+taiyo_unajyu-f+alpha_version2+20261219193009.csa",
      blackName: "taiyo_unajyu-f",
      whiteName: "alpha_version2",
      ply: 182,
    });
  });

  it("parsePlayingGameList/extraColumnsAndInvalidLines", () => {
    const text = [
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+20261219200001.csa 12 extra column",
      "",
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+20261219200002.csa", // 手数なし
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+20261219200003.csa abc", // 手数が数値でない
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+20261219200004.kif 5", // 拡張子が異なる
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+20261219200005.csa 5", // 要素が足りない
      "./x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+2026121920000.csa 5", // 時刻が不正
      "./x/2026/12/19/wdoor+floodgate-600-10F+baz+qux+20261219200006.csa 34\r",
      "",
    ].join("\n");
    const games = parsePlayingGameList(text, baseURL);
    expect(games).toHaveLength(2);
    expect(games[0].id).toBe("wdoor+floodgate-600-10F+baz+qux+20261219200006");
    expect(games[0].rule).toBe("floodgate-600-10F");
    expect(games[0].ply).toBe(34);
    expect(games[1].id).toBe("wdoor+floodgate-300-10F+foo+bar+20261219200001");
    expect(games[1].ply).toBe(12);
    expect(games[1].url).toBe(
      "https://wdoor.c.u-tokyo.ac.jp/shogi/x/2026/12/19/wdoor+floodgate-300-10F+foo+bar+20261219200001.csa",
    );
  });

  it("listPlayingGames", async () => {
    mockAPI.loadRemoteTextFile.mockResolvedValueOnce(floodgateResources);
    mockAPI.loadRemoteTextFile.mockResolvedValueOnce(samplePlayingGameList);

    const games = await listPlayingGames();

    expect(mockAPI.loadRemoteTextFile).toBeCalledTimes(2);
    expect(mockAPI.loadRemoteTextFile.mock.calls[0][0]).toBe(
      "https://sunfish-shogi.github.io/shogihome/floodgate/resources.json",
    );
    expect(mockAPI.loadRemoteTextFile.mock.calls[1][0]).toBe(
      "https://wdoor.c.u-tokyo.ac.jp/shogi/x/playing.txt",
    );
    expect(games).toHaveLength(11);
    expect(games[0].url).toBe(
      "https://wdoor.c.u-tokyo.ac.jp/shogi/x/2026/12/19/wdoor+floodgate-300-10F+Mimizuku_a003b+OneOH55V29+20261219200011.csa",
    );

    // resources.json はキャッシュされる
    mockAPI.loadRemoteTextFile.mockResolvedValueOnce(samplePlayingGameList);
    await listPlayingGames();
    expect(mockAPI.loadRemoteTextFile).toBeCalledTimes(3);
    expect(mockAPI.loadRemoteTextFile.mock.calls[2][0]).toBe(
      "https://wdoor.c.u-tokyo.ac.jp/shogi/x/playing.txt",
    );
  });
  describe("stop switch", () => {
    // resources.json はモジュール内でキャッシュされるので、ケースごとにモジュールを読み直す。
    async function loadIsolatedModules() {
      vi.resetModules();
      const floodgate = await import("@/renderer/external/floodgate");
      const api = (await import("@/renderer/ipc/api")).default as Mocked<API>;
      return { listPlayingGames: floodgate.listPlayingGames, api };
    }

    it.each([
      ["v2 is missing", {}],
      ["playingGameList is missing", { v2: { recordBaseURL: baseURL } }],
      ["recordBaseURL is missing", { v2: { playingGameList: `${baseURL}x/playing.txt` } }],
      ["playingGameList is empty", { v2: { playingGameList: "", recordBaseURL: baseURL } }],
      [
        "recordBaseURL is empty",
        { v2: { playingGameList: `${baseURL}x/playing.txt`, recordBaseURL: "" } },
      ],
    ])("does not request the list when %s", async (_, resources) => {
      const { listPlayingGames, api } = await loadIsolatedModules();
      api.loadRemoteTextFile.mockResolvedValueOnce(
        JSON.stringify({
          playingGameList:
            "https://sunfish-shogi.github.io/shogihome/floodgate/fallback/empty_playing.txt",
          ...resources,
        }),
      );

      const games = await listPlayingGames();

      expect(games).toEqual([]);
      expect(api.loadRemoteTextFile).toBeCalledTimes(1);
      expect(api.loadRemoteTextFile.mock.calls[0][0]).toBe(
        "https://sunfish-shogi.github.io/shogihome/floodgate/resources.json",
      );
    });
  });
});
