import { SearchInfo } from "@/renderer/players/player.js";
import { USIPlayer } from "@/renderer/players/usi.js";
import {
  AnalysisSettings,
  AnalysisTargetTurn,
  defaultAnalysisSettings,
} from "@/common/settings/analysis.js";
import { AppSettings } from "@/common/settings/app.js";
import { USIEngine } from "@/common/settings/usi.js";
import { Color, ImmutableNode, Move, reverseColor } from "tsshogi";
import { SearchInfoSenderType } from "@/common/record/types.js";
import { RecordManager } from "@/renderer/record/manager.js";
import { scoreToPercentage } from "@/common/record/score.js";
import { useAppSettings } from "./settings.js";
import { t } from "@/common/i18n/index.js";

type FinishCallback = () => void;
type ErrorCallback = (e: unknown) => void;
type AbortCallback = (e: unknown) => void;

export class AnalysisManager {
  private researcher?: USIPlayer;
  private settings = defaultAnalysisSettings();
  private lastSearchInfo?: SearchInfo;
  private searchInfo?: SearchInfo;
  // 探索中の局面。Record#usi は呼び出しのたびに指し手を辿って文字列を生成するため、
  // 探索開始時に取得した値を保持し、探索結果の照合に使い回す。
  private searching?: { usi: string; node: ImmutableNode };
  private timerHandle?: number;
  private closed = false;
  // 解析を開始してから、終了・中断するまで true
  private running = false;
  private onFinish: FinishCallback = () => {
    /* noop */
  };
  private onError: ErrorCallback = () => {
    /* noop */
  };
  private onAbort: AbortCallback = () => {
    /* noop */
  };

  constructor(
    private recordManager: RecordManager,
    private option?: {
      // 有効にすると解析終了時にエンジンを終了せず、次の start() で再利用する。
      // エンジンの終了は呼び出し元が close() で行う。
      keepEngine?: boolean;
    },
  ) {}

  on(event: "finish", handler: FinishCallback): this;
  on(event: "error", handler: ErrorCallback): this;
  // 解析を続けられなくなって中断した場合に呼ばれる。この場合 finish は呼ばれない。
  on(event: "abort", handler: AbortCallback): this;
  on(event: string, handler: unknown): this {
    switch (event) {
      case "finish":
        this.onFinish = handler as FinishCallback;
        break;
      case "error":
        this.onError = handler as ErrorCallback;
        break;
      case "abort":
        this.onAbort = handler as AbortCallback;
        break;
    }
    return this;
  }

  async start(settings: AnalysisSettings): Promise<void> {
    if (!settings.usi) {
      throw new Error("エンジンが設定されていません。");
    }
    this.closed = false;
    if (this.option?.keepEngine && this.researcher) {
      await this.researcher.readyNewGame();
    } else {
      await this.setupEngine(settings.usi as USIEngine);
    }
    // エンジンの起動処理中に close() が呼ばれた場合は解析を開始せずに終了する。
    if (this.closed) {
      return;
    }
    this.settings = settings;
    this.lastSearchInfo = undefined;
    this.searchInfo = undefined;
    this.searching = undefined;
    this.recordManager.changePly(this.firstPly());
    if (this.settings.descending && !(this.recordManager.record.current.move instanceof Move)) {
      // 降順の場合に「投了」や「中断」などの特殊な指し手はスキップする。
      this.recordManager.goBack();
    }
    this.running = true;
    setTimeout(() => this.search());
  }

  private firstPly(): number {
    if (!this.settings.descending) {
      // 昇順の場合
      if (this.settings.startCriteria.enableNumber) {
        // 開始手数が指定されている場合はそれに従う。
        return this.minPly();
      } else {
        // 開始手数が指定されていない場合は棋譜の先頭から開始する。
        return 0;
      }
    } else {
      // 降順の場合
      if (this.settings.endCriteria.enableNumber) {
        // 終了手数が指定されている場合はそれに従う。
        return this.settings.endCriteria.number;
      } else {
        // 終了手数が指定されていない場合は棋譜の末尾から開始する。
        return this.recordManager.record.length;
      }
    }
  }

  // 開始手数が指定されている場合に探索する最小の手数を返す。
  private minPly(): number {
    // 全ての局面を解析する場合は、開始手数の指し手の悪手判定のために 1 手前の局面から探索する。
    // 片側の手番のみを解析する場合は悪手判定を行わないため、開始手数の局面から探索する。
    return this.isOneSided()
      ? this.settings.startCriteria.number
      : this.settings.startCriteria.number - 1;
  }

  // 現在の局面が開始手数・終了手数で指定された範囲内かどうかを返す。
  private isInRange(): boolean {
    const ply = this.recordManager.record.current.ply;
    if (this.settings.startCriteria.enableNumber && ply < this.minPly()) {
      return false;
    }
    if (this.settings.endCriteria.enableNumber && ply > this.settings.endCriteria.number) {
      return false;
    }
    return true;
  }

  // 片側の手番の局面のみを解析するかどうか
  private isOneSided(): boolean {
    return this.settings.targetTurn !== AnalysisTargetTurn.ALL;
  }

  // 現在の局面が探索対象かどうかを返す。
  // 片側の手番のみを解析する場合は、対象の手番が指す局面だけを探索する。
  private isTargetPosition(): boolean {
    if (!this.isOneSided()) {
      return true;
    }
    const color = this.recordManager.record.position.color;
    return this.settings.targetTurn === AnalysisTargetTurn.BLACK
      ? color === Color.BLACK
      : color === Color.WHITE;
  }

  close(): void {
    this.closed = true;
    this.running = false;
    this.searching = undefined;
    this.clearTimer();
    this.closeEngine().catch((e) => {
      this.onError(e);
    });
  }

  private async setupEngine(engine: USIEngine): Promise<void> {
    if (this.researcher) {
      throw new Error(
        "AnalysisManager#setupEngine: 前回のエンジンが終了していません。数秒待ってからもう一度試してください。",
      );
    }
    const appSettings = useAppSettings();
    const researcher = new USIPlayer(
      engine,
      { timeoutSeconds: appSettings.engineTimeoutSeconds },
      this.updateSearchInfo.bind(this),
      this.onEngineClosedUnexpectedly.bind(this),
    );
    await researcher.launch();
    await researcher.readyNewGame();
    // 起動処理中に close() が呼ばれていた場合は、起動したエンジンを確実に終了して放置しない。
    // (close() 時点では this.researcher が未設定のため closeEngine() では終了できない。)
    if (this.closed) {
      await researcher.close();
      return;
    }
    this.researcher = researcher;
  }

  private async closeEngine(): Promise<void> {
    if (this.researcher) {
      await this.researcher.close();
      this.researcher = undefined;
    }
  }

  private searchNextPosition() {
    // 次の局面へ移動する。
    const lastPly = this.recordManager.record.current.ply;
    if (!this.settings.descending) {
      // 昇順の場合
      this.recordManager.goForward();
      // 終了条件を満たしている場合はここで打ち切る。
      if (
        this.settings.endCriteria.enableNumber &&
        this.recordManager.record.current.ply > this.settings.endCriteria.number
      ) {
        this.finish();
        return;
      }
    } else {
      // 降順の場合
      this.recordManager.goBack();
      // 終了条件を満たしている場合はここで打ち切る。
      if (
        this.settings.startCriteria.enableNumber &&
        this.recordManager.record.current.ply < this.minPly()
      ) {
        this.finish();
        return;
      }
    }
    // 局面が変わっていない場合は終了する。
    const record = this.recordManager.record;
    if (record.current.ply === lastPly) {
      this.finish();
      return;
    }
    this.search();
  }

  private search(): void {
    // 探索を始める前に終了・中断した場合は何もしない。
    if (!this.running) {
      return;
    }
    // タイマーを解除する。
    this.clearTimer();
    // エンジンが初期化されていない場合は終了する。
    if (!this.researcher) {
      this.onError(new Error("エンジンが初期化されていません。"));
      this.finish();
      return;
    }
    // 解析範囲外の局面の場合は終了する。
    // (開始手数が棋譜の手数を超えている場合など、最初の局面が範囲外になることがある。)
    if (!this.isInRange()) {
      this.finish();
      return;
    }
    // 探索対象でない局面は探索せずに次の局面へ進む。
    if (!this.isTargetPosition()) {
      this.searchNextPosition();
      return;
    }
    // 探索情報をシフトする。
    this.lastSearchInfo = this.searchInfo;
    this.searchInfo = undefined;
    // 最終局面の場合は終了する。
    const record = this.recordManager.record;
    if (!record.current.next && !(record.current.move instanceof Move)) {
      this.finish();
      return;
    }
    // タイマーをセットする。
    this.setTimer();
    // 探索を開始する。
    const usi = record.usi;
    this.searching = { usi, node: record.current };
    this.researcher.startResearch(record.position, usi).catch((e) => {
      this.onError(e);
    });
  }

  // エンジンが異常終了した場合は、残りの局面を解析できないので中断する。
  private onEngineClosedUnexpectedly(): void {
    // 解析中でない場合は、次に start() を呼んだときに再初期化の失敗として通知される。
    if (!this.running) {
      return;
    }
    this.running = false;
    this.clearTimer();
    this.searching = undefined;
    this.onAbort(new Error(t.engineProcessWasClosedUnexpectedly));
    if (!this.option?.keepEngine) {
      this.close();
    }
  }

  private finish(): void {
    this.running = false;
    this.clearTimer();
    // 解析終了後に遅れて届く探索結果を取り込まないようにする。
    this.searching = undefined;
    this.onFinish();
    if (!this.option?.keepEngine) {
      this.close();
    }
  }

  private setTimer(): void {
    this.timerHandle = window.setTimeout(() => {
      this.researcher?.flushUSIInfo();
      this.onResult();
      this.searchNextPosition();
    }, this.settings.perMoveCriteria.maxSeconds * 1e3);
  }

  private clearTimer(): void {
    if (this.timerHandle) {
      clearTimeout(this.timerHandle);
      this.timerHandle = undefined;
    }
  }

  private onResult(): void {
    if (this.isOneSided()) {
      this.onOneSidedResult();
      return;
    }
    if (!this.searchInfo || !this.lastSearchInfo) {
      return;
    }
    const searchInfo1 = this.settings.descending ? this.searchInfo : this.lastSearchInfo;
    const searchInfo2 = this.settings.descending ? this.lastSearchInfo : this.searchInfo;
    // 逆順の場合は 1 手後の局面に結果を書き込む
    const orgPly = this.recordManager.record.current.ply;
    if (this.settings.descending) {
      this.recordManager.changePly(orgPly + 1);
    }
    // 直前の指し手の結果を出すので、次の手番に対して反転した値を使用する。
    const color = reverseColor(this.recordManager.record.position.color);
    const sign = color === Color.BLACK ? 1 : -1;
    // 手番側から見た評価値
    const negaScore = searchInfo2.score !== undefined ? searchInfo2.score * sign : undefined;
    // 1 手前の局面からの評価値の変動
    const scoreDelta =
      searchInfo2.score !== undefined && searchInfo1.score !== undefined
        ? (searchInfo2.score - searchInfo1.score) * sign
        : undefined;
    // エンジンが示す最善手と一致しているかどうか
    const actualMove = this.recordManager.record.current.move;
    const isBestMove =
      actualMove instanceof Move && searchInfo1.pv ? actualMove.equals(searchInfo1.pv[0]) : false;
    // コメントの先頭に付与するヘッダーを作成する。
    const appSettings = useAppSettings();
    let header = "";
    if (scoreDelta !== undefined && negaScore !== undefined && !isBestMove) {
      const text = getMoveAccuracyText(negaScore - scoreDelta, negaScore, appSettings);
      if (text) {
        header = `【${text}】`;
      }
    }
    // コメントを書き込む。
    this.recordManager.appendSearchComment(
      SearchInfoSenderType.RESEARCHER,
      appSettings.searchCommentFormat,
      searchInfo2,
      this.settings.commentBehavior,
      {
        header,
        engineName: this.settings.usi?.name,
      },
    );
    // 逆順の場合は元の局面に戻す。
    if (this.settings.descending) {
      this.recordManager.changePly(orgPly);
    }
  }

  // 片側の手番のみを解析する場合の結果の書き込み。
  // 直前の局面を探索していないため評価値の変動が分からず、悪手・疑問手などの判定は行わない。
  private onOneSidedResult(): void {
    if (!this.searchInfo) {
      return;
    }
    const appSettings = useAppSettings();
    this.recordManager.appendSearchComment(
      SearchInfoSenderType.RESEARCHER,
      appSettings.searchCommentFormat,
      this.searchInfo,
      this.settings.commentBehavior,
      {
        engineName: this.settings.usi?.name,
      },
    );
  }

  updateSearchInfo(info: SearchInfo): void {
    // エンジンを再利用する連続解析では、前のファイル (前の局面) に対する探索結果が
    // 探索停止後に遅れて届くことがある。現在の解析対象局面と一致しない情報は、
    // 別の局面 (例: 次のファイルの初期局面) に誤って書き込まれてしまうため破棄する。
    // 局面の一致は探索開始時に保持した USI 文字列で判定し、棋譜自体が別のファイルへ
    // 差し替わっていないことをノードの同一性で確認する。
    // (次のファイルの初期局面は前のファイルの初期局面と USI 文字列が一致し得るため、
    //  文字列の比較だけでは不十分。)
    if (
      !this.searching ||
      info.usi !== this.searching.usi ||
      this.recordManager.record.current !== this.searching.node
    ) {
      return;
    }
    this.recordManager.updateSearchInfo(SearchInfoSenderType.RESEARCHER, info);
    this.searchInfo = info;
  }
}

function getMoveAccuracyText(
  before: number,
  after: number,
  appSettings: AppSettings,
): string | null {
  const loss =
    scoreToPercentage(before, appSettings.coefficientInSigmoid) -
    scoreToPercentage(after, appSettings.coefficientInSigmoid);
  if (loss >= appSettings.badMoveLevelThreshold4) {
    return t.blunder;
  } else if (loss >= appSettings.badMoveLevelThreshold3) {
    return t.mistake;
  } else if (loss >= appSettings.badMoveLevelThreshold2) {
    return t.dubious;
  } else if (loss >= appSettings.badMoveLevelThreshold1) {
    return t.inaccuracy;
  }
  return null;
}
