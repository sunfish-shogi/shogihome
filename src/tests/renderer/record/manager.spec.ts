import { CommentBehavior, SearchCommentFormat } from "@/common/settings/comment.js";
import {
  Color,
  importCSA,
  importKIF,
  InitialPositionSFEN,
  InitialPositionType,
  Move,
  PieceType,
  Record,
  RecordFormatType,
  RecordMetadataKey,
  SpecialMoveType,
  Square,
  formatPV,
  specialMove,
} from "tsshogi";
import { SCORE_MATE_INFINITE } from "@/common/game/usi.js";
import { SearchInfoSenderType } from "@/common/record/types.js";
import { RecordManager } from "@/renderer/record/manager.js";
import api from "@/renderer/ipc/api.js";
import { LogLevel } from "@/common/log.js";
import { RecordPatch } from "@/common/file/history.js";

describe("record/manager", () => {
  it("new", () => {
    const recordManager = new RecordManager();
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.STANDARD);
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.positionCounts.size).toBe(1);
    expect(recordManager.positionCounts.get(InitialPositionSFEN.STANDARD)).toBe(1);
  });

  // Web 版はリロード時に localStorage から読んだ棋譜をコンストラクタへ渡す。
  // 評価値はコメントとして保存されているので、この経路でも customData の復元が要る。
  it("new/withRecord", () => {
    const record = importKIF(`手合割：平手
手数----指手---------消費時間--
   1 ７六歩(77)   ( 0:00/00:00:00)
**評価値=80
`) as Record;
    const recordManager = new RecordManager(record);
    recordManager.changePly(1);
    expect(recordManager.record.current.customData).toStrictEqual({
      playerSearchInfo: { score: 80 },
    });
  });

  it("reset", () => {
    const recordManager = new RecordManager();
    recordManager.appendMove({ move: specialMove(SpecialMoveType.RESIGN) });
    expect(recordManager.record.moves).toHaveLength(2);
    expect(recordManager.unsaved).toBeTruthy();

    // 指定した局面 (SFEN) で初期化する。
    recordManager.resetBySFEN(InitialPositionSFEN.HANDICAP_4PIECES);
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.HANDICAP_4PIECES);
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.positionCounts.size).toBe(1);
    expect(recordManager.positionCounts.get(InitialPositionSFEN.HANDICAP_4PIECES)).toBe(1);

    // 1 手追加する。
    recordManager.appendMove({ move: specialMove(SpecialMoveType.RESIGN) });
    expect(recordManager.record.moves).toHaveLength(2);
    expect(recordManager.unsaved).toBeTruthy();

    // 指定した局面で初期化する。
    recordManager.resetByInitialPositionType(InitialPositionType.HANDICAP_ROOK);
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.HANDICAP_ROOK);
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.positionCounts.size).toBe(1);
    expect(recordManager.positionCounts.get(InitialPositionSFEN.HANDICAP_ROOK)).toBe(1);

    // 1 手追加する。
    recordManager.appendMove({
      move: new Move(new Square(3, 3), new Square(3, 4), false, Color.WHITE, PieceType.PAWN, null),
    });
    expect(recordManager.record.moves).toHaveLength(2);
    expect(recordManager.record.current.ply).toBe(1);
    expect(recordManager.unsaved).toBeTruthy();

    // 指し手をすべて削除する。
    recordManager.reset();
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.HANDICAP_ROOK);
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.positionCounts.size).toBe(1);
    expect(recordManager.positionCounts.get(InitialPositionSFEN.HANDICAP_ROOK)).toBe(1);

    // 1 手追加する。
    recordManager.appendMove({
      move: new Move(new Square(3, 3), new Square(3, 4), false, Color.WHITE, PieceType.PAWN, null),
    });
    expect(recordManager.record.moves).toHaveLength(2);
    expect(recordManager.record.current.ply).toBe(1);
    expect(recordManager.unsaved).toBeTruthy();

    // 現在の局面で初期化する。
    recordManager.resetByPosition(recordManager.record.position);
    expect(recordManager.record.position.sfen).toBe(
      "lnsgkgsnl/7b1/pppppp1pp/6p2/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
    );
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.unsaved).toBeTruthy();
    expect(recordManager.positionCounts.size).toBe(1);
    expect(
      recordManager.positionCounts.get(
        "lnsgkgsnl/7b1/pppppp1pp/6p2/9/9/PPPPPPPPP/1B5R1/LNSGKGSNL b - 1",
      ),
    ).toBe(1);
  });

  it("appendComment", () => {
    const recordManager = new RecordManager();
    recordManager.appendComment("aaa", CommentBehavior.INSERT);
    expect(recordManager.record.current.comment).toBe("aaa");
    expect(recordManager.unsaved).toBeTruthy();
    recordManager.appendComment("aaa", CommentBehavior.NONE);
    expect(recordManager.record.current.comment).toBe("aaa");
    recordManager.appendComment("bbb", CommentBehavior.INSERT);
    expect(recordManager.record.current.comment).toBe("bbb\naaa");
    recordManager.appendComment("ccc", CommentBehavior.APPEND);
    expect(recordManager.record.current.comment).toBe("bbb\naaa\nccc");
    recordManager.appendComment("ddd", CommentBehavior.OVERWRITE);
    expect(recordManager.record.current.comment).toBe("ddd");
    recordManager.appendComment("", CommentBehavior.INSERT);
    expect(recordManager.record.current.comment).toBe("ddd");
  });

  it("appendSearchComment", () => {
    const recordManager = new RecordManager();
    recordManager.appendSearchComment(
      SearchInfoSenderType.RESEARCHER,
      SearchCommentFormat.SHOGIHOME,
      {
        depth: 8,
        score: 158,
        nodes: 123456,
        pv: [
          new Move(new Square(7, 7), new Square(7, 6), false, Color.BLACK, PieceType.PAWN, null),
          new Move(new Square(3, 3), new Square(3, 4), false, Color.WHITE, PieceType.PAWN, null),
        ],
      },
      CommentBehavior.INSERT,
      {
        engineName: "Engine01",
      },
    );
    recordManager.appendSearchComment(
      SearchInfoSenderType.PLAYER,
      SearchCommentFormat.SHOGIHOME,
      {
        depth: 10,
        score: 210,
        nodes: 12345678,
        pv: [
          new Move(new Square(2, 7), new Square(2, 6), false, Color.BLACK, PieceType.PAWN, null),
          new Move(new Square(3, 3), new Square(3, 4), false, Color.WHITE, PieceType.PAWN, null),
        ],
      },
      CommentBehavior.INSERT,
    );
    expect(recordManager.record.current.comment).toBe(
      "先手有望\n*評価値=210\n*読み筋=▲２六歩△３四歩\n*深さ=10\n*ノード数=12345678\n\n互角\n#評価値=158\n#読み筋=▲７六歩△３四歩\n#深さ=8\n#ノード数=123456\n#エンジン=Engine01\n",
    );
    expect(recordManager.unsaved).toBeTruthy();
  });

  it("appendSearchComment/mate", () => {
    const recordManager = new RecordManager();
    recordManager.appendSearchComment(
      SearchInfoSenderType.PLAYER,
      SearchCommentFormat.SHOGIHOME,
      { mate: 15 },
      CommentBehavior.APPEND,
      { engineName: "Engine01" },
    );
    recordManager.appendSearchComment(
      SearchInfoSenderType.RESEARCHER,
      SearchCommentFormat.SHOGIHOME,
      { mate: -SCORE_MATE_INFINITE },
      CommentBehavior.APPEND,
      { engineName: "Engine02" },
    );
    expect(recordManager.record.current.comment).toBe(
      "*詰み=先手勝ち:15手\n*エンジン=Engine01\n\n#詰み=後手勝ち\n#エンジン=Engine02\n",
    );
    expect(recordManager.unsaved).toBeTruthy();
  });

  it("appendSearchComment/third-party", () => {
    const recordManager = new RecordManager();
    const pv1 = [
      new Move(new Square(5, 3), new Square(5, 4), false, Color.WHITE, PieceType.PAWN, null),
      new Move(new Square(2, 5), new Square(3, 3), true, Color.BLACK, PieceType.KNIGHT, null),
    ];
    const pv2 = [
      new Move(PieceType.GOLD, new Square(5, 4), false, Color.BLACK, PieceType.GOLD, null),
      new Move(new Square(5, 3), new Square(6, 2), false, Color.WHITE, PieceType.KING, null),
    ];
    const pv3 = [
      new Move(new Square(7, 8), new Square(3, 8), true, Color.WHITE, PieceType.ROOK, null),
      new Move(PieceType.PAWN, new Square(3, 7), false, Color.BLACK, PieceType.PAWN, null),
    ];
    const searchInfo1 = { depth: 10, score: 210, nodes: 12345678, pv: pv1 };
    const searchInfo2 = { depth: 15, mate: 22, pv: pv2 };
    const searchInfo3 = { mate: -16, nodes: 123456, pv: pv3 };
    const searchInfo4 = { pv: pv3 };
    for (const format of [
      SearchCommentFormat.FLOODGATE,
      SearchCommentFormat.CSA3,
      SearchCommentFormat.SHOGIGUI,
    ]) {
      for (const sender of [SearchInfoSenderType.PLAYER, SearchInfoSenderType.RESEARCHER]) {
        recordManager.appendSearchComment(sender, format, searchInfo1, CommentBehavior.APPEND);
        recordManager.appendSearchComment(sender, format, searchInfo2, CommentBehavior.APPEND);
        recordManager.appendSearchComment(sender, format, searchInfo3, CommentBehavior.APPEND);
        recordManager.appendSearchComment(sender, format, searchInfo4, CommentBehavior.APPEND);
      }
    }
    expect(recordManager.record.current.comment).toBe(
      // Floodgate
      "* 210 -5354FU +2533NK\n" +
        "* 30000 +0054KI -5362OU\n" +
        "* -30000 -7838RY +0037FU\n" +
        "* 0 -7838RY +0037FU\n" +
        "* 210 -5354FU +2533NK\n" +
        "* 30000 +0054KI -5362OU\n" +
        "* -30000 -7838RY +0037FU\n" +
        "* 0 -7838RY +0037FU\n" +
        // CSA V3
        "* 210 -5354FU +2533NK #12345678\n" +
        "* 30000 +0054KI -5362OU\n" +
        "* -30000 -7838RY +0037FU #123456\n" +
        "* 0 -7838RY +0037FU\n" +
        "* 210 -5354FU +2533NK #12345678\n" +
        "* 30000 +0054KI -5362OU\n" +
        "* -30000 -7838RY +0037FU #123456\n" +
        "* 0 -7838RY +0037FU\n" +
        // ShogiGUI
        "*対局 深さ 10 ノード数 12345678 評価値 210 読み筋 △５四歩(53) ▲３三桂成(25)\n" +
        "*対局 深さ 15 評価値 30000 読み筋 ▲５四金打 △６二玉(53)\n" +
        "*対局 ノード数 123456 評価値 -30000 読み筋 △３八飛成(78) ▲３七歩打\n" +
        "*対局 読み筋 △３八飛成(78) ▲３七歩打\n" +
        "*解析 深さ 10 ノード数 12345678 評価値 210 読み筋 △５四歩(53) ▲３三桂成(25)\n" +
        "*解析 深さ 15 評価値 30000 読み筋 ▲５四金打 △６二玉(53)\n" +
        "*解析 ノード数 123456 評価値 -30000 読み筋 △３八飛成(78) ▲３七歩打\n" +
        "*解析 読み筋 △３八飛成(78) ▲３七歩打",
    );
  });

  describe("inCommentPVs", () => {
    it("standard", () => {
      const recordManager = new RecordManager();
      recordManager.importRecord(
        "l2g2gnl/1r2k2p1/2ns1pPs1/p1pp1R3/1p6p/P1PPS2B1/1PS1P3P/2GK1G3/LN6L b 4Pbn 71",
      );
      recordManager.updateComment(`
#読み筋=▲４七飛△４二金▲４四歩△同　歩▲同　角△４三歩▲５五角△３三桂▲６五歩△６二金▲６四歩△５四銀▲４四歩△５一桂▲４三歩成△同　金▲同　飛成△同　玉
*読み筋=▲４七飛△４二金▲６五歩△同　桂▲同　銀△同　歩▲４四歩`);
      const pvs = recordManager.inCommentPVs;
      expect(pvs).toHaveLength(2);
      expect(formatPV(recordManager.record.position, pvs[0])).toBe(
        "▲４七飛△４二金▲４四歩△同　歩▲同　角△４三歩▲５五角△３三桂▲６五歩△６二金▲６四歩△５四銀▲４四歩△５一桂▲４三歩成△同　金▲同　飛成△同　玉",
      );
      expect(formatPV(recordManager.record.position, pvs[1])).toBe(
        "▲４七飛△４二金▲６五歩△同　桂▲同　銀△同　歩▲４四歩",
      );
    });

    it("floodgate", () => {
      const recordManager = new RecordManager();
      recordManager.importRecord(
        "l2g2gnl/1r2k2p1/2ns1pPs1/p1pp1R3/1p6p/P1PPS2B1/1PS1P3P/2GK1G3/LN6L b 4Pbn 71",
      );
      recordManager.updateComment(
        "* -800 +4447HI -3142KI +0044FU -4344FU +2644KA -0043FU +4455KA -2133KE +6665FU -6162KI +6564FU -6354GI +0044FU -0051KE +4443TO -4243KI +4743RY -5243OU",
      );
      const pvs = recordManager.inCommentPVs;
      expect(pvs).toHaveLength(1);
      expect(formatPV(recordManager.record.position, pvs[0])).toBe(
        "▲４七飛△４二金▲４四歩△同　歩▲同　角△４三歩▲５五角△３三桂▲６五歩△６二金▲６四歩△５四銀▲４四歩△５一桂▲４三歩成△同　金▲同　飛成△同　玉",
      );
    });

    it("shogi-gui", () => {
      const recordManager = new RecordManager();
      recordManager.importRecord(
        "lnsgk1snl/6gb1/p1pppp2p/6R2/9/1rP6/P2PPPP1P/1BG6/LNS1KGSNL w 3P2p 16",
      );
      recordManager.updateComment(
        "*対局 時間 00:00.8 深さ 22/28 ノード数 744743 評価値 88 読み筋 ▲３四飛(24) △３三角(22) ▲５八玉(59) △５二玉(51) ▲３六歩(37) △７六飛(86) ▲７七角(88) △７四飛(76) ▲同　飛(34) △同　歩(73) ▲２四歩打 △２五飛打 ▲３七桂(29) △２九飛成(25) ▲４五桂(37) △４四角(33) ▲同　角(77) △同　歩(43) ▲８二歩打 △同　銀(71) ▲５五角打 \n" +
          "*解析 0 △ 候補1 時間 00:00.0 深さ 32 ノード数 1 評価値 0 読み筋 △３三角(22) \n" +
          "*解析 0  候補2 時間 00:00.0 深さ 32 ノード数 1 評価値 0 読み筋 △３三角(22) \n",
      );
      const pvs = recordManager.inCommentPVs;
      expect(pvs).toHaveLength(3);
      expect(formatPV(recordManager.record.position, pvs[0])).toBe(
        "△３三角▲５八玉△５二玉▲３六歩△７六飛▲７七角△７四飛▲同　飛△同　歩▲２四歩△２五飛▲３七桂△２九飛成▲４五桂△４四角▲同　角△同　歩▲８二歩△同　銀▲５五角",
      );
      expect(formatPV(recordManager.record.position, pvs[1])).toBe("△３三角");
      expect(formatPV(recordManager.record.position, pvs[2])).toBe("△３三角");
    });

    it("piyo-shogi", () => {
      const recordManager = new RecordManager();
      recordManager.importRecord(
        "ln1g1kb1l/1r4g2/p2p1snp1/4spp1p/1pp1p2N1/2PP1PS1P/PPBSP1P2/2G1G2R1/LN1K4L b P 41",
      );
      recordManager.updateComment(
        "#指し手[62]△７五歩  ▲３三桂成  △同金  ▲７五歩  △同角  ▲４八飛  △６四角  ▲７九玉  △７四桂打  ▲４五歩  △８六歩  ▲同歩  △同桂  ▲８八金  △３二玉  ",
      );
      expect(recordManager.inCommentPVs).toHaveLength(1);
      expect(formatPV(recordManager.record.position, recordManager.inCommentPVs[0])).toBe(
        "▲３三桂成△同　金▲７五歩△同　角▲４八飛△６四角▲７九玉△７四桂▲４五歩△８六歩▲同　歩△同　桂▲８八金△３二玉",
      );
    });

    it("kishin-analytics", () => {
      const recordManager = new RecordManager();
      recordManager.importRecord(
        "ln2k2nl/1r4gb1/p1pgpp1p1/5sP1p/9/3PPS3/PPP1SP2P/2G1G2R1/LN1K3NL w S3Pbp 54",
      );
      recordManager.updateComment(
        "* Engine suisho Version Suisho5/YaneuraOu-V7.50 候補1 深さ 13/19 ノード数 596119 評価値 -47 読み筋 △７四金(63) ▲５五歩(56)\n" +
          "* Engine suisho Version Suisho5/YaneuraOu-V7.50 候補2 深さ 12/14 ノード数 596119 評価値 -46 読み筋 △１三角(22) ▲１六歩(17) △５二玉(51) ▲１五歩(16) △同　歩(14) ▲同　香(19) △４六角(13) ▲同　歩(47) △１五香(11) ▲１二銀打 △４九銀打 ▲２一銀(12) △５八銀成(49) ▲同　飛(28)\n" +
          "* Engine suisho Version Suisho5/YaneuraOu-V7.50 候補3 深さ 12/19 ノード数 596119 評価値 -20 読み筋 △３八歩打 ▲同　飛(28) △２七角打 ▲３七飛(38) △４九角成(27) ▲５九金(58) △８五馬(49) ▲５八金(59) △７四歩(73) ▲１六歩(17)",
      );
      const pvs = recordManager.inCommentPVs;
      expect(pvs).toHaveLength(3);
      expect(formatPV(recordManager.record.position, pvs[0])).toBe("△７四金▲５五歩");
    });
  });

  it("setGameStartMetadata/csa-v2-time", () => {
    const recordManager = new RecordManager();
    recordManager.setGameStartMetadata({
      gameTitle: "New Game",
      blackName: "Player 1",
      whiteName: "Player 2",
      blackTimeLimit: { timeSeconds: 600, byoyomi: 30, increment: 0 },
      whiteTimeLimit: { timeSeconds: 600, byoyomi: 30, increment: 0 },
    });
    const metadata = recordManager.record.metadata;
    expect(metadata.getStandardMetadata(RecordMetadataKey.TITLE)).toBe("New Game");
    expect(metadata.getStandardMetadata(RecordMetadataKey.BLACK_NAME)).toBe("Player 1");
    expect(metadata.getStandardMetadata(RecordMetadataKey.WHITE_NAME)).toBe("Player 2");
    expect(metadata.getStandardMetadata(RecordMetadataKey.TIME_LIMIT)).toBe("10:00+30");
    expect(metadata.getStandardMetadata(RecordMetadataKey.BLACK_TIME_LIMIT)).toBeUndefined();
    expect(metadata.getStandardMetadata(RecordMetadataKey.WHITE_TIME_LIMIT)).toBeUndefined();
  });

  it("setGameStartMetadata/csa-v3-time", () => {
    const recordManager = new RecordManager();
    recordManager.setGameStartMetadata({
      blackTimeLimit: { timeSeconds: 300, byoyomi: 0, increment: 5 },
      whiteTimeLimit: { timeSeconds: 150, byoyomi: 0, increment: 5 },
    });
    const metadata = recordManager.record.metadata;
    expect(metadata.getStandardMetadata(RecordMetadataKey.TIME_LIMIT)).toBeUndefined();
    expect(metadata.getStandardMetadata(RecordMetadataKey.BLACK_TIME_LIMIT)).toBe("300+0+5");
    expect(metadata.getStandardMetadata(RecordMetadataKey.WHITE_TIME_LIMIT)).toBe("150+0+5");
  });

  it("appendMovesSilently", () => {
    const recordManager = new RecordManager();
    recordManager.appendMovesSilently([
      new Move(new Square(7, 7), new Square(7, 6), false, Color.BLACK, PieceType.PAWN, null),
      new Move(new Square(3, 3), new Square(3, 4), false, Color.WHITE, PieceType.PAWN, null),
    ]);
    expect(recordManager.record.current.ply).toBe(0);
    expect(recordManager.record.moves).toHaveLength(3);
    expect(recordManager.unsaved).toBeTruthy();
    expect(recordManager.positionCounts.size).toBe(3);
  });

  it("importRecord", () => {
    const recordManager = new RecordManager();
    expect(
      recordManager.importRecord(`手合割：平手
手数----指手---------消費時間--
   1 ２六歩(27)   ( 0:00/00:00:00)
   2 ８四歩(83)   ( 0:00/00:00:00)
**評価値=80
*
*#評価値=-60
   3 ７六歩(77)   ( 0:00/00:00:00)
**詰み=先手勝ち
*
*#詰み=後手勝ち
   4 ８五歩(84)   ( 0:00/00:00:00)
**詰み=先手勝ち:15手
*
*#詰み=後手勝ち:8手
`),
    ).toBeUndefined();
    recordManager.changePly(2);
    expect(recordManager.record.current.customData).toStrictEqual({
      playerSearchInfo: { score: 80 },
      researchInfo: { score: -60 },
    });
    recordManager.changePly(3);
    expect(recordManager.record.current.customData).toStrictEqual({
      playerSearchInfo: { mate: SCORE_MATE_INFINITE },
      researchInfo: { mate: -SCORE_MATE_INFINITE },
    });
    recordManager.changePly(4);
    expect(recordManager.record.current.customData).toStrictEqual({
      playerSearchInfo: { mate: 15 },
      researchInfo: { mate: -8 },
    });
    expect(recordManager.unsaved).toBeTruthy();
    expect(recordManager.positionCounts.size).toBe(5);

    expect(recordManager.importRecord(InitialPositionSFEN.TSUME_SHOGI)).toBeUndefined();
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.TSUME_SHOGI);
    expect(recordManager.record.moves).toHaveLength(1);
    expect(recordManager.unsaved).toBeTruthy();
    expect(recordManager.positionCounts.size).toBe(1);

    expect(
      recordManager.importRecord(
        `手合割：平手
1 ２六歩(27)
2 ８四歩(83)
3 ２五歩(26)`,
        { markAsSaved: false },
      ),
    ).toBeUndefined();
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.STANDARD);
    expect(recordManager.record.moves).toHaveLength(4);
    expect(recordManager.unsaved).toBeTruthy();
    expect(recordManager.positionCounts.size).toBe(4);

    expect(
      recordManager.importRecord(
        `手合割：平手
▲５八飛    △８四歩    ▲７六歩    △８五歩    ▲７七角`,
        { markAsSaved: true },
      ),
    ).toBeUndefined();
    expect(recordManager.record.position.sfen).toBe(InitialPositionSFEN.STANDARD);
    expect(recordManager.record.moves).toHaveLength(6);
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.positionCounts.size).toBe(6);

    expect(
      recordManager.importRecord(`手合割：平手`, { type: RecordFormatType.SFEN }),
    ).toBeInstanceOf(Error);
    expect(recordManager.record.moves).toHaveLength(6);
    expect(recordManager.unsaved).toBeFalsy();
    expect(recordManager.positionCounts.size).toBe(6);
  });

  describe("importRecordFromRemoteURL", () => {
    const url = "https://example.com/record.kif";
    const kif2 = ["手合割：平手", "   1 ７六歩(77)", "   2 ３四歩(33)", ""].join("\n");
    const kif4 = [
      "手合割：平手",
      "   1 ７六歩(77)",
      "   2 ３四歩(33)",
      "   3 ２六歩(27)",
      "   4 ８四歩(83)",
      "",
    ].join("\n");

    it("moveToLastMoveIfSelected", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif2);
      const recordManager = new RecordManager();
      await recordManager.importRecordFromRemoteURL(url);
      expect(recordManager.sourceURL).toBe(url);
      recordManager.changePly(Number.MAX_SAFE_INTEGER);
      expect(recordManager.record.current.ply).toBe(2);
      load.mockResolvedValueOnce(kif4);
      await recordManager.importRecordFromRemoteURL();
      expect(load).toHaveBeenLastCalledWith(url);
      expect(recordManager.record.moves).toHaveLength(5);
      expect(recordManager.record.current.ply).toBe(4);
    });

    it("keepPositionIfNotLastMove", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif2);
      const recordManager = new RecordManager();
      await recordManager.importRecordFromRemoteURL(url);
      recordManager.changePly(1);
      load.mockResolvedValueOnce(kif4);
      await recordManager.importRecordFromRemoteURL();
      expect(recordManager.record.moves).toHaveLength(5);
      expect(recordManager.record.current.ply).toBe(1);
    });

    it("gameFinished", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif2);
      const recordManager = new RecordManager();
      await expect(recordManager.importRecordFromRemoteURL(url)).resolves.toEqual({
        gameFinished: false,
      });
      // 本譜の末尾に投了が追加された。
      load.mockResolvedValueOnce(kif4 + "   5 投了\n");
      await expect(recordManager.importRecordFromRemoteURL()).resolves.toEqual({
        gameFinished: true,
      });
    });

    it("gameFinished/noMoves", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce("手合割：平手\n");
      const recordManager = new RecordManager();
      await expect(recordManager.importRecordFromRemoteURL(url)).resolves.toEqual({
        gameFinished: false,
      });
      expect(recordManager.record.moves).toHaveLength(1);
    });

    it("gameFinished/interrupt", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif4 + "   5 中断\n");
      const recordManager = new RecordManager();
      await expect(recordManager.importRecordFromRemoteURL(url)).resolves.toEqual({
        gameFinished: true,
      });
    });

    it("gameFinished/branch", async () => {
      // 分岐の末尾が投了でも本譜が終局していなければ終局とみなさない。
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(
        kif4.replace("   2 ３四歩(33)", "   2 ３四歩(33)+") +
          ["", "変化：2手", "   2 ８四歩(83)", "   3 投了", ""].join("\n"),
      );
      const recordManager = new RecordManager();
      await expect(recordManager.importRecordFromRemoteURL(url)).resolves.toEqual({
        gameFinished: false,
      });
      expect(recordManager.record.moves).toHaveLength(5);
    });

    it("discardIfRecordReplacedDuringFetch", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif2);
      const recordManager = new RecordManager();
      await recordManager.importRecordFromRemoteURL(url);
      let resolve!: (data: string) => void;
      load.mockReturnValueOnce(new Promise((r) => (resolve = r)));
      const promise = recordManager.importRecordFromRemoteURL();
      // 取得中に別の棋譜 (同じ開始局面) を開く。
      expect(recordManager.importRecord(kif2, { type: RecordFormatType.KIF })).toBeUndefined();
      resolve(kif4);
      await expect(promise).resolves.toBeUndefined();
      expect(recordManager.sourceURL).toBeUndefined();
      expect(recordManager.record.moves).toHaveLength(3);
    });

    it("discardIfCannotApply", async () => {
      const load = vi.spyOn(api, "loadRemoteTextFile");
      load.mockResolvedValueOnce(kif2);
      const recordManager = new RecordManager();
      await recordManager.importRecordFromRemoteURL(url);
      load.mockResolvedValueOnce(kif4);
      await expect(
        recordManager.importRecordFromRemoteURL(undefined, { canApply: () => false }),
      ).resolves.toBeUndefined();
      expect(recordManager.sourceURL).toBe(url);
      expect(recordManager.record.moves).toHaveLength(3);
    });
  });

  it("positionCounts", () => {
    const recordManager = new RecordManager();
    recordManager.importRecord(`手合割：平手
▲２六歩 △３四歩 ▲７六歩 △４四歩 ▲４八銀
変化：1手
▲７六歩 △３四歩 ▲２六歩 △４四歩 ▲２五歩`);
    expect(recordManager.positionCounts.size).toBe(9);
    for (const [sfen, count] of [
      [InitialPositionSFEN.STANDARD, 1],
      ["lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1", 1],
      ["lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1", 2],
      ["lnsgkgsnl/1r5b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 1", 2],
      ["lnsgkgsnl/1r5b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B3S1R1/LNSGKG1NL w - 1", 1],
    ] as [string, unknown][]) {
      expect(recordManager.positionCounts.get(sfen)).toBe(count);
    }

    recordManager.changePly(3);
    recordManager.removeNextMove();
    expect(recordManager.positionCounts.size).toBe(8);
    for (const [sfen, count] of [
      [InitialPositionSFEN.STANDARD, 1],
      ["lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/7P1/PPPPPPP1P/1B5R1/LNSGKGSNL b - 1", 1],
      ["lnsgkgsnl/1r5b1/pppppp1pp/6p2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL w - 1", 2],
      ["lnsgkgsnl/1r5b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B5R1/LNSGKGSNL b - 1", 1],
      ["lnsgkgsnl/1r5b1/ppppp2pp/5pp2/9/2P4P1/PP1PPPP1P/1B3S1R1/LNSGKG1NL w - 1", undefined],
    ] as [string, unknown][]) {
      expect(recordManager.positionCounts.get(sfen)).toBe(count);
    }
  });
  describe("hasMillisecondTime", () => {
    const csaV3 = ["V3.0", "PI", "+", "+7776FU", "T1.234", "-3334FU", "T2", ""].join("\n");
    const csaV3IntegerSeconds = ["V3.0", "PI", "+", "+7776FU", "T1", "-3334FU", "T2", ""].join(
      "\n",
    );
    const csaV2 = ["V2.2", "PI", "+", "+7776FU", "T1", "-3334FU", "T2", ""].join("\n");

    it("importRecord/csa-v3", () => {
      const recordManager = new RecordManager();
      expect(recordManager.hasMillisecondTime).toBeFalsy();
      expect(recordManager.importRecord(csaV3)).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeTruthy();
      recordManager.reset();
      expect(recordManager.hasMillisecondTime).toBeFalsy();
    });

    it("importRecord/csa-v2", () => {
      const recordManager = new RecordManager();
      expect(recordManager.importRecord(csaV2)).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeFalsy();
    });

    it("importRecord/csa-v3-integer-seconds", () => {
      // CSA V3 形式でも整数秒の消費時間しか含まない場合はミリ秒を表示しない。
      const recordManager = new RecordManager();
      expect(recordManager.importRecord(csaV3IntegerSeconds)).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeFalsy();
    });

    it("new/withRecord", () => {
      const record = importCSA(csaV3) as Record;
      expect(new RecordManager(record).hasMillisecondTime).toBeTruthy();
      expect(new RecordManager(importCSA(csaV2) as Record).hasMillisecondTime).toBeFalsy();
    });

    it("importRecord/merge", () => {
      const recordManager = new RecordManager();
      expect(recordManager.importRecord(csaV3, { mode: "mergeIntoRoot" })).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeTruthy();
    });

    it("importRecordFromBuffer", () => {
      const recordManager = new RecordManager();
      const data = new TextEncoder().encode(csaV3);
      expect(recordManager.importRecordFromBuffer(data, "test.csa")).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeTruthy();
      expect(
        recordManager.importRecordFromBuffer(new TextEncoder().encode(csaV2), "test.csa"),
      ).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeFalsy();
    });

    it("appendMove", () => {
      const recordManager = new RecordManager();
      recordManager.appendMove({
        move: recordManager.record.position.createMoveByUSI("7g7f")!,
        elapsedMs: 3000,
      });
      expect(recordManager.hasMillisecondTime).toBeFalsy();
      recordManager.appendMove({
        move: recordManager.record.position.createMoveByUSI("3c3d")!,
        elapsedMs: 1234,
      });
      expect(recordManager.hasMillisecondTime).toBeTruthy();
      recordManager.resetByInitialPositionType(InitialPositionType.STANDARD);
      expect(recordManager.hasMillisecondTime).toBeFalsy();
    });
  });

  describe("saveRecordFile", () => {
    const path = "/path/to/record.kifu";

    function setup() {
      const addHistory = vi.spyOn(api, "addRecordFileHistory").mockReturnValue();
      const saveBackup = vi.spyOn(api, "saveRecordFileBackup").mockResolvedValue();
      const recordManager = new RecordManager();
      append(recordManager, "7g7f");
      let resolve!: () => void;
      let reject!: (e: Error) => void;
      const write = vi.fn((data: Uint8Array) => {
        expect(new TextDecoder().decode(data)).toContain("７六歩");
        return new Promise<void>((res, rej) => {
          resolve = res;
          reject = rej;
        });
      });
      return {
        recordManager,
        addHistory,
        saveBackup,
        write,
        resolve: () => resolve(),
        reject: () => reject(new Error("EACCES")),
      };
    }

    function append(recordManager: RecordManager, usi: string) {
      const move = recordManager.record.position.createMoveByUSI(usi)!;
      expect(recordManager.appendMove({ move })).toBeTruthy();
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("success", async () => {
      const { recordManager, addHistory, write, resolve } = setup();
      const saving = recordManager.saveRecordFile(path, {}, write);
      expect(recordManager.unsaved).toBeTruthy();
      expect(recordManager.recordFilePath).toBeUndefined();
      expect(addHistory).not.toBeCalled();
      resolve();
      await saving;
      expect(recordManager.unsaved).toBeFalsy();
      expect(recordManager.recordFilePath).toBe(path);
      expect(addHistory.mock.calls).toStrictEqual([[path]]);
      // 同じファイルに保存しなおしても履歴は増えない。
      const saving2 = recordManager.saveRecordFile(path, {}, write);
      resolve();
      await saving2;
      expect(addHistory).toBeCalledTimes(1);
    });

    it("skipHistory", async () => {
      const { recordManager, addHistory, write, resolve } = setup();
      const saving = recordManager.saveRecordFile(path, { skipHistory: true }, write);
      resolve();
      await saving;
      expect(recordManager.unsaved).toBeFalsy();
      expect(addHistory).not.toBeCalled();
    });

    it("failure", async () => {
      const { recordManager, addHistory, saveBackup, write, reject } = setup();
      const saving = recordManager.saveRecordFile(path, {}, write);
      reject();
      await expect(saving).rejects.toThrow("EACCES");
      expect(recordManager.unsaved).toBeTruthy();
      expect(recordManager.recordFilePath).toBeUndefined();
      expect(addHistory).not.toBeCalled();
      recordManager.reset();
      expect(saveBackup).toBeCalledTimes(1);
    });

    it("unknownExtension", async () => {
      const { recordManager, write } = setup();
      await expect(recordManager.saveRecordFile("/record.txt", {}, write)).rejects.toThrow();
      expect(write).not.toBeCalled();
      expect(recordManager.unsaved).toBeTruthy();
    });

    // 書き込み中に編集した場合は、編集した内容がまだ保存されていない。
    it("editedWhileWriting", async () => {
      const { recordManager, saveBackup, write, resolve } = setup();
      const saving = recordManager.saveRecordFile(path, {}, write);
      append(recordManager, "3c3d");
      resolve();
      await saving;
      expect(recordManager.recordFilePath).toBe(path);
      expect(recordManager.unsaved).toBeTruthy();
      recordManager.reset();
      expect(saveBackup).toBeCalledTimes(1);
      expect(saveBackup.mock.calls[0][0]).toContain("３四歩");
    });

    // 自動保存が終わる前に、同じ棋譜を別のファイルへ保存する場合がある。
    it("olderSaveFinishedLater", async () => {
      const { recordManager, addHistory, write, resolve } = setup();
      const autoSaving = recordManager.saveRecordFile("/auto/save.kifu", {}, write);
      await recordManager.saveRecordFile(path, {}, async () => {});
      expect(recordManager.recordFilePath).toBe(path);
      resolve();
      await autoSaving;
      expect(recordManager.recordFilePath).toBe(path);
      expect(recordManager.unsaved).toBeFalsy();
      expect(addHistory.mock.calls).toStrictEqual([[path], ["/auto/save.kifu"]]);
    });

    // 同じファイルへの書き込みが重なった場合は、始めた順に書き込む。
    it("samePath", async () => {
      const { recordManager, addHistory, write, resolve } = setup();
      const files: string[] = [];
      const autoSaving = recordManager.saveRecordFile(path, {}, async (data) => {
        await write(data);
        files.push(new TextDecoder().decode(data));
      });
      append(recordManager, "3c3d");
      const saving = recordManager.saveRecordFile(path, {}, async (data) => {
        files.push(new TextDecoder().decode(data));
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(files).toHaveLength(0);
      resolve();
      await Promise.all([autoSaving, saving]);
      expect(files).toHaveLength(2);
      expect(files[1]).toContain("３四歩");
      expect(recordManager.unsaved).toBeFalsy();
      expect(addHistory).toBeCalledTimes(1);
    });

    // 並列対局ではワーカーごとに RecordManager が異なる。
    it("samePath/differentManagers", async () => {
      const game1 = setup();
      const game2 = new RecordManager();
      append(game2, "2g2f");
      const saving1 = game1.recordManager.saveRecordFile(path, {}, game1.write);
      const write2 = vi.fn().mockResolvedValue(undefined);
      const saving2 = game2.saveRecordFile(path, {}, write2);
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(write2).not.toBeCalled();
      // 別のファイルへの書き込みは待たせない。
      const write3 = vi.fn().mockResolvedValue(undefined);
      await game2.saveRecordFile("/path/to/another.kifu", {}, write3);
      expect(write3).toBeCalledTimes(1);
      game1.resolve();
      await Promise.all([saving1, saving2]);
      expect(write2).toBeCalledTimes(1);
    });

    it("samePath/olderSaveFailed", async () => {
      const { recordManager, addHistory, write, reject } = setup();
      const autoSaving = recordManager.saveRecordFile(path, {}, write);
      const write2 = vi.fn().mockResolvedValue(undefined);
      const saving = recordManager.saveRecordFile(path, {}, write2);
      reject();
      await expect(autoSaving).rejects.toThrow("EACCES");
      await saving;
      expect(write2).toBeCalledTimes(1);
      expect(addHistory.mock.calls).toStrictEqual([[path]]);
      expect(recordManager.unsaved).toBeFalsy();
      expect(recordManager.recordFilePath).toBe(path);
    });

    it("newerSaveFailed", async () => {
      const { recordManager, write, resolve } = setup();
      const autoSaving = recordManager.saveRecordFile("/auto/save.kifu", {}, write);
      await expect(
        recordManager.saveRecordFile(path, {}, () => Promise.reject(new Error("EACCES"))),
      ).rejects.toThrow();
      resolve();
      await autoSaving;
      expect(recordManager.recordFilePath).toBe("/auto/save.kifu");
      expect(recordManager.unsaved).toBeFalsy();
    });

    // 連続対局では、自動保存の書き込み中に次の対局の棋譜へ切り替わる。
    describe("replacedWhileWriting", () => {
      it.each([
        ["reset", (recordManager: RecordManager) => recordManager.reset()],
        [
          "import",
          (recordManager: RecordManager) => {
            recordManager.importRecord("position startpos moves 2g2f", { markAsSaved: true });
          },
        ],
      ])("success/%s", async (_, replace) => {
        const { recordManager, addHistory, saveBackup, write, resolve } = setup();
        const saving = recordManager.saveRecordFile(path, {}, write);
        replace(recordManager);
        recordManager.updateComment("次の棋譜");
        resolve();
        await saving;
        // 新しい棋譜には影響しない。
        expect(recordManager.recordFilePath).toBeUndefined();
        expect(recordManager.unsaved).toBeTruthy();
        expect(addHistory.mock.calls).toStrictEqual([[path]]);
        // 保存できた棋譜はバックアップしない。
        expect(saveBackup).not.toBeCalled();
      });

      it("failure", async () => {
        const { recordManager, addHistory, saveBackup, write, reject } = setup();
        const saving = recordManager.saveRecordFile(path, {}, write);
        recordManager.reset();
        expect(saveBackup).not.toBeCalled();
        append(recordManager, "2g2f");
        reject();
        await expect(saving).rejects.toThrow("EACCES");
        expect(addHistory).not.toBeCalled();
        // 書き込めなかった棋譜は、差し替え前の内容でバックアップする。
        await vi.waitFor(() => expect(saveBackup).toBeCalledTimes(1));
        expect(saveBackup.mock.calls[0][0]).toContain("７六歩");
        expect(saveBackup.mock.calls[0][0]).not.toContain("２六歩");
      });

      // ウィンドウを閉じる時は、切り替える前の棋譜のバックアップも待つ。
      it("closeBeforeFailure", async () => {
        const { recordManager, saveBackup, write, reject } = setup();
        const saving = recordManager.saveRecordFile(path, {}, write);
        recordManager.reset();
        const onClosed = vi.fn();
        const closing = recordManager.saveBackup().then(onClosed);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(onClosed).not.toBeCalled();
        reject();
        await expect(saving).rejects.toThrow("EACCES");
        await closing;
        expect(saveBackup).toBeCalledTimes(1);
        expect(saveBackup.mock.calls[0][0]).toContain("７六歩");
      });

      // 現在の棋譜のバックアップに失敗しても、切り替える前の棋譜のバックアップを待つ。
      it("failedToBackupCurrentRecord", async () => {
        const { recordManager, saveBackup, write, reject } = setup();
        const saving = recordManager.saveRecordFile(path, {}, write);
        recordManager.reset();
        append(recordManager, "2g2f");
        saveBackup.mockRejectedValueOnce(new Error("backup failed"));
        const onClosed = vi.fn();
        const closing = recordManager.saveBackup().catch(onClosed);
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(saveBackup).toBeCalledTimes(1);
        expect(onClosed).not.toBeCalled();
        reject();
        await expect(saving).rejects.toThrow("EACCES");
        await closing;
        expect(onClosed.mock.calls[0][0].message).toBe("backup failed");
        expect(saveBackup).toBeCalledTimes(2);
        expect(saveBackup.mock.calls[1][0]).toContain("７六歩");
      });
    });
  });

  describe("backup", () => {
    const csaV3 = ["V3.0", "PI", "+", "+7776FU", "T1.234", "-3334FU", "T2", ""].join("\n");
    const csaV3IntegerSeconds = ["V3.0", "PI", "+", "+7776FU", "T1", "-3334FU", "T2", ""].join(
      "\n",
    );
    const kifWithBranch = `手合割：平手
手数----指手---------消費時間--
   1 ７六歩(77)   ( 0:01/00:00:01)
   2 ３四歩(33)   ( 0:02/00:00:02)+
   3 ２六歩(27)   ( 0:03/00:00:04)

変化：2手
   2 ８四歩(83)   ( 0:05/00:00:05)
   3 ６八銀(79)   ( 0:06/00:00:07)
`;
    const dump = (recordManager: RecordManager) => {
      const nodes: [number, string, number, number][] = [];
      recordManager.record.forEach((node) => {
        const move = node.move instanceof Move ? node.move.usi : node.move.type;
        nodes.push([node.ply, move, node.elapsedMs, node.totalElapsedMs]);
      });
      return nodes;
    };

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("saveBackup/withMilliseconds", async () => {
      const saveRecordFileBackup = vi.spyOn(api, "saveRecordFileBackup").mockResolvedValue();
      const recordManager = new RecordManager();
      expect(recordManager.importRecord(csaV3)).toBeUndefined();
      await recordManager.saveBackup();
      expect(saveRecordFileBackup).toBeCalledTimes(1);
      const [kif, patch] = saveRecordFileBackup.mock.calls[0];
      expect(kif).toContain("( 0:01/00:00:01)");
      expect(patch).toEqual({ nodeCount: 3, nodes: [{ index: 1, elapsedMs: 1234 }] });
    });

    it("saveBackup/withoutMilliseconds", async () => {
      const saveRecordFileBackup = vi.spyOn(api, "saveRecordFileBackup").mockResolvedValue();
      const recordManager = new RecordManager();
      expect(recordManager.importRecord(csaV3IntegerSeconds)).toBeUndefined();
      await recordManager.saveBackup();
      expect(saveRecordFileBackup).toBeCalledTimes(1);
      expect(saveRecordFileBackup.mock.calls[0][1]).toBeUndefined();
    });

    it("saveBackup/roundTrip", async () => {
      const saveRecordFileBackup = vi.spyOn(api, "saveRecordFileBackup").mockResolvedValue();
      const source = new RecordManager();
      const append = (usi: string, elapsedMs: number) => {
        const move = source.record.position.createMoveByUSI(usi)!;
        expect(source.appendMove({ move, elapsedMs })).toBeTruthy();
      };
      append("7g7f", 1234);
      append("3c3d", 2000);
      append("2g2f", 3456);
      expect(
        source.appendMove({ move: specialMove(SpecialMoveType.RESIGN), elapsedMs: 4567 }),
      ).toBeTruthy();
      source.changePly(1);
      append("8c8d", 5678);
      append("6i7h", 789);
      await source.saveBackup();
      expect(saveRecordFileBackup).toBeCalledTimes(1);
      const [kif, patch] = saveRecordFileBackup.mock.calls[0];
      expect(patch?.nodes.map((node) => node.index)).toEqual([1, 3, 4, 5, 6]);

      const restored = new RecordManager();
      expect(
        restored.importRecord(kif, { type: RecordFormatType.KIF, markAsSaved: true, patch }),
      ).toBeUndefined();
      expect(restored.hasMillisecondTime).toBeTruthy();
      expect(dump(restored)).toEqual(dump(source));
      expect(dump(restored)).toHaveLength(7);
    });

    it("importRecord/patch", () => {
      const recordManager = new RecordManager();
      const err = recordManager.importRecord(kifWithBranch, {
        type: RecordFormatType.KIF,
        patch: {
          nodeCount: 6,
          nodes: [
            { index: 1, elapsedMs: 1100 },
            { index: 4, elapsedMs: 5500 },
          ],
        },
      });
      expect(err).toBeUndefined();
      expect(recordManager.hasMillisecondTime).toBeTruthy();
      expect(dump(recordManager).map(([, , ms, total]) => [ms, total])).toEqual([
        [0, 0],
        [1100, 1100],
        [2000, 2000],
        [3000, 4100],
        [5500, 5500],
        [6000, 7100],
      ]);
    });

    it("importRecord/patch/mismatch", () => {
      const log = vi.spyOn(api, "log").mockReturnValue();
      const patches = [
        { nodeCount: 5, nodes: [{ index: 1, elapsedMs: 1100 }] },
        { nodeCount: 6, nodes: [{ index: 6, elapsedMs: 1100 }] },
        {
          nodeCount: 6,
          nodes: [
            { index: 1, elapsedMs: 1100 },
            { index: 2, elapsedMs: 3300 },
          ],
        },
      ];
      for (const patch of patches) {
        const recordManager = new RecordManager();
        const err = recordManager.importRecord(kifWithBranch, {
          type: RecordFormatType.KIF,
          patch,
        });
        expect(err).toBeUndefined();
        expect(recordManager.hasMillisecondTime).toBeFalsy();
        expect(dump(recordManager).map(([, , ms]) => ms)).toEqual([
          0, 1000, 2000, 3000, 5000, 6000,
        ]);
      }
      expect(log).toBeCalledTimes(patches.length);
      expect(log.mock.calls[0][0]).toBe(LogLevel.WARN);
    });

    it("importRecord/patch/malformed", () => {
      const log = vi.spyOn(api, "log").mockReturnValue();
      const patches = [
        "broken",
        { nodeCount: 6 },
        { nodeCount: 6, nodes: null },
        { nodeCount: 6, nodes: [{ index: 1, elapsedMs: 1100 }, null] },
        { nodeCount: 6, nodes: [{ index: "1", elapsedMs: 1100 }] },
        { nodeCount: 6, nodes: [{ index: -1, elapsedMs: 1100 }] },
        { nodeCount: 6, nodes: [{ index: 1.5, elapsedMs: 1100 }] },
        { nodeCount: 6, nodes: [{ index: 1, elapsedMs: "1100" }] },
      ];
      for (const patch of patches) {
        const recordManager = new RecordManager();
        const err = recordManager.importRecord(kifWithBranch, {
          type: RecordFormatType.KIF,
          patch: patch as unknown as RecordPatch,
        });
        expect(err).toBeUndefined();
        expect(recordManager.hasMillisecondTime).toBeFalsy();
        expect(dump(recordManager).map(([, , ms]) => ms)).toEqual([
          0, 1000, 2000, 3000, 5000, 6000,
        ]);
      }
      expect(log).toBeCalledTimes(patches.length);
    });
  });
});
