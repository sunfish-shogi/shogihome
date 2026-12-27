import { getDateString, getDateTimeString } from "@/common/helpers/datetime.js";
import { TimeLimitSettings } from "@/common/settings/game.js";
import {
  detectRecordFormat,
  DoMoveOption,
  exportKIF,
  ImmutablePosition,
  ImmutableRecord,
  importCSA,
  importKI2,
  importKIF,
  InitialPositionType,
  initialPositionTypeToSFEN,
  Move,
  Position,
  PositionChange,
  Record,
  RecordFormatType,
  RecordMetadataKey,
  reverseColor,
  SpecialMove,
  SpecialMoveType,
  importJKFString,
  ImmutableNode,
} from "tsshogi";
import { CommentBehavior, SearchCommentFormat } from "@/common/settings/comment.js";
import { t, localizeError } from "@/common/i18n/index.js";
import {
  ExportOptions,
  ExportResult,
  detectRecordFileFormatByPath,
  exportRecordAsBuffer,
  importRecordFromBuffer,
} from "@/common/file/record.js";
import api from "@/renderer/ipc/api.js";
import { RecordPatch } from "@/common/file/history.js";
import { applyRecordPatch, createRecordPatch } from "@/renderer/record/patch.js";
import { LogLevel } from "@/common/log.js";
import { secondsToMMSS } from "@/common/helpers/time.js";
import { RecordCustomData, SearchInfo, SearchInfoSenderType } from "@/common/record/types.js";
import {
  buildFloodgateSearchComment,
  buildSearchComment,
  buildCSA3SearchComment,
  parseComment,
  buildShogiGUISearchComment,
  getPVsFromSearchComment,
} from "@/common/record/comment.js";

type replaceRecordOption = {
  path?: string;
  markAsSaved?: boolean;
  skipHistory?: boolean;
};

export type ImportRecordOption = {
  type?: RecordFormatType;
  mode?: "standard" | "mergeIntoRoot" | "mergeIntoCurrent";
  markAsSaved?: boolean;
  /** 自動バックアップから復元する場合に、KIF 形式で失われた情報を補う。 */
  patch?: RecordPatch;
};

function restoreCustomData(record: Record): void {
  record.forEach((node) => {
    node.customData = parseComment(node.comment, node.customData as RecordCustomData);
  });
}

function isMillisecondTime(elapsedMs: number): boolean {
  return elapsedMs % 1000 !== 0;
}

function containsMillisecondTime(record: ImmutableRecord): boolean {
  let found = false;
  record.forEach((node) => {
    if (isMillisecondTime(node.elapsedMs)) {
      found = true;
    }
  });
  return found;
}

/**
 * 本譜の末尾が終局を表す特殊な指し手かどうかを判定する。
 * 0 手の棋譜 (末尾が開始局面) は終局とみなさない。中断は終局とみなす。
 */
function isGameFinished(record: ImmutableRecord): boolean {
  let node = record.first;
  while (node.next) {
    node = node.next;
  }
  return !(node.move instanceof Move) && node.move.type !== SpecialMoveType.START;
}

export type RemoteRecordImportResult = {
  /** 取得した棋譜の本譜が終局しているかどうか */
  gameFinished: boolean;
};

function formatTimeLimitCSAV3(settings: TimeLimitSettings): string {
  return settings.timeSeconds + "+" + settings.byoyomi + "+" + settings.increment;
}

function formatTimeLimitCSAV2(settings: TimeLimitSettings): string {
  return secondsToMMSS(settings.timeSeconds) + "+" + String(settings.byoyomi).padStart(2, "0");
}

type GameStartMetadata = {
  gameTitle?: string;
  blackName?: string;
  whiteName?: string;
  blackTimeLimit: TimeLimitSettings;
  whiteTimeLimit: TimeLimitSettings;
};

type AppendMoveParams = {
  move: Move | SpecialMove | SpecialMoveType;
  moveOption?: DoMoveOption;
  elapsedMs?: number;
};

type BackupOptions = {
  returnCode?: string;
};

export type ChangePositionHandler = () => void;
export type UpdateTreeHandler = () => void;
export type UpdateCommentHandler = () => void;
export type UpdateBookmarkHandler = () => void;
export type UpdateCustomDataHandler = () => void;
export type BackupHandler = () => BackupOptions | null | void;

// ファイルパスごとの、最後に始めた書き込みの完了を待つ Promise
// 並列対局のように複数の RecordManager が同じファイルへ書き込む場合があるため、全体で共有する。
const writes = new Map<string, Promise<void>>();

export class RecordManager {
  private _recordFilePath?: string;
  private _unsaved = false;
  // 棋譜を変更するたびに増える番号と、別の棋譜に切り替えるたびに増える番号。
  // ファイルへの書き込みを待つ間に、棋譜が変更されたかどうかを調べるために使用する。
  private revision = 0;
  private documentID = 0;
  // 書き込み中の棋譜の revision と、書き込みの完了を待つ Promise
  private saving?: { revision: number; promise: Promise<void> };
  // 保存を開始した順の番号と、recordFilePath に反映した保存の番号
  private lastSaveID = 0;
  private appliedSaveID = 0;
  // 別の棋譜に切り替えた時に開始したバックアップの完了を待つ Promise
  private backgroundBackup: Promise<void> = Promise.resolve();
  private _sourceURL?: string;
  private _positionCounts = new Map<string, number>();
  private _hasMillisecondTime = false;
  private changePositionHandler: ChangePositionHandler | null = null;
  private updateTreeHandler: UpdateTreeHandler | null = null;
  private updateCommentHandler: UpdateCommentHandler | null = null;
  private updateBookmarkHandler: UpdateBookmarkHandler | null = null;
  private updateCustomDataHandler: UpdateCustomDataHandler | null = null;
  private backupHandler: BackupHandler | null = null;

  constructor(private _record: Record = new Record()) {
    this.resetPositionCounts();
    this.bindRecordHandlers();
    // 評価値などはコメントとして保存され、customData はそこから復元する。
    // 外から渡された棋譜 (Web 版が localStorage から読んだもの) にもこれが要る。
    restoreCustomData(this._record);
    this._hasMillisecondTime = containsMillisecondTime(this._record);
  }

  get record(): ImmutableRecord {
    return this._record;
  }

  get recordFilePath(): string | undefined {
    return this._recordFilePath;
  }

  get unsaved(): boolean {
    return this._unsaved;
  }

  get sourceURL(): string | undefined {
    return this._sourceURL;
  }

  get positionCounts(): ReadonlyMap<string, number> {
    return this._positionCounts;
  }

  /**
   * 消費時間がミリ秒単位で記録されているかどうかを返します。
   * 整数秒ではない消費時間を持つ手を含む棋譜を開いた場合や、対局でそのような消費時間が記録された場合に
   * true になります。
   */
  get hasMillisecondTime(): boolean {
    return this._hasMillisecondTime;
  }

  private markAsUnsaved(): void {
    this._unsaved = true;
    this.revision++;
  }

  private onChangeDocument(): void {
    this.documentID++;
    this.revision++;
  }

  private updateRecordFilePath(recordFilePath: string | undefined, skipHistory?: boolean): void {
    if (recordFilePath === this._recordFilePath) {
      return;
    }
    this._recordFilePath = recordFilePath;
    if (recordFilePath && !skipHistory) {
      api.addRecordFileHistory(recordFilePath);
    }
  }

  /**
   * 未保存の棋譜をバックアップします。既に切り替えた棋譜のバックアップが残っている場合は、その完了も待ちます。
   */
  async saveBackup(): Promise<void> {
    try {
      await this.backupCurrentRecord();
    } finally {
      await this.waitForBackgroundBackup();
    }
  }

  /**
   * 既に切り替えた棋譜のバックアップの完了を待ちます。バックアップに失敗しても reject しません。
   */
  waitForBackgroundBackup(): Promise<void> {
    return this.backgroundBackup;
  }

  private async backupCurrentRecord(): Promise<void> {
    if (!this.unsaved) {
      return;
    }
    const opts = this.onBackup();
    const kif = exportKIF(this.record, opts || {});
    const patch = createRecordPatch(this.record, kif);
    // 同じ内容をファイルへ書き込んでいる途中であれば、失敗した場合だけバックアップする。
    if (this.saving?.revision === this.revision) {
      const saved = await this.saving.promise.then(
        () => true,
        () => false,
      );
      if (saved) {
        return;
      }
    }
    await api.saveRecordFileBackup(kif, patch);
  }

  private saveBackupOnBackground(): void {
    const previous = this.backgroundBackup;
    const current = this.backupCurrentRecord().catch((e) => {
      api.log(LogLevel.ERROR, `RecordManager#saveBackupOnBackground: failed to save backup: ${e}`);
    });
    this.backgroundBackup = previous.then(() => current);
  }

  private clearRecord(position?: ImmutablePosition): void {
    this.saveBackupOnBackground();
    this._record.clear(position);
    this.onChangeDocument();
    this._unsaved = false;
    this._recordFilePath = undefined;
    this._sourceURL = undefined;
    this._hasMillisecondTime = false;
    this.onChangePosition();
    this.onUpdateTree();
  }

  private replaceRecord(record: Record, option?: replaceRecordOption): void {
    this.saveBackupOnBackground();
    this._record = record;
    this.onChangeDocument();
    this.resetPositionCounts();
    this.bindRecordHandlers();
    this.updateRecordFilePath(option?.path, option?.skipHistory);
    this._unsaved = !option?.markAsSaved;
    this._sourceURL = undefined;
    this._hasMillisecondTime = containsMillisecondTime(this._record);
    restoreCustomData(this._record);
    this.onChangePosition();
    this.onUpdateTree();
  }

  reset(): void {
    this.clearRecord();
  }

  resetByInitialPositionType(startPosition: InitialPositionType): void {
    this.resetBySFEN(initialPositionTypeToSFEN(startPosition));
  }

  resetBySFEN(sfen: string): boolean {
    const position = new Position();
    if (!position.resetBySFEN(sfen)) {
      return false;
    }
    this.clearRecord(position);
    return true;
  }

  resetByUSEN(usen: string, branch?: number, ply?: number): Error | undefined {
    const record = Record.newByUSEN(usen, branch, ply);
    if (record instanceof Error) {
      return record;
    }
    this.replaceRecord(record, { markAsSaved: true });
  }

  resetByPosition(position: ImmutablePosition): void {
    this.clearRecord(position);
    this.markAsUnsaved();
  }

  private parseRecordData(data: string, type?: RecordFormatType): Record | Error {
    let recordOrError: Record | Error;
    switch (type || detectRecordFormat(data)) {
      case RecordFormatType.SFEN: {
        const position = Position.newBySFEN(data);
        recordOrError = position ? new Record(position) : new Error(t.failedToParseSFEN);
        break;
      }
      case RecordFormatType.USI:
        recordOrError = Record.newByUSI(data);
        break;
      case RecordFormatType.KIF:
        recordOrError = importKIF(data);
        break;
      case RecordFormatType.KI2:
        recordOrError = importKI2(data);
        break;
      case RecordFormatType.CSA:
        recordOrError = importCSA(data);
        break;
      case RecordFormatType.JKF:
        recordOrError = importJKFString(data);
        break;
      case RecordFormatType.USEN:
        recordOrError = Record.newByUSEN(data);
        break;
      default:
        recordOrError = new Error(t.failedToDetectRecordFormat);
        break;
    }
    if (recordOrError instanceof Error) {
      return localizeError(recordOrError);
    }
    return recordOrError;
  }

  importRecord(data: string, option?: ImportRecordOption): Error | undefined {
    const recordOrError = this.parseRecordData(data, option?.type);
    if (recordOrError instanceof Error) {
      return recordOrError;
    }
    if (option?.patch && !applyRecordPatch(recordOrError, option.patch)) {
      api.log(LogLevel.WARN, "RecordManager#importRecord: patch does not match the record");
    }
    switch (option?.mode || "standard") {
      case "standard":
        this.replaceRecord(recordOrError, option);
        break;
      case "mergeIntoRoot":
        return this.mergeRecord(recordOrError);
      case "mergeIntoCurrent":
        return this.mergeRecordIntoCurrent(recordOrError);
    }
  }

  importRecordFromBuffer(
    data: Uint8Array,
    path: string,
    option?: { autoDetect?: boolean; skipHistory?: boolean },
  ): Error | undefined {
    const format = detectRecordFileFormatByPath(path);
    if (!format) {
      return new Error(`${t.unknownFileExtension}: ${path}`);
    }
    const recordOrError = importRecordFromBuffer(data, format, option);
    if (recordOrError instanceof Error) {
      return localizeError(recordOrError);
    }
    this.replaceRecord(recordOrError, {
      path,
      markAsSaved: true,
      skipHistory: option?.skipHistory,
    });
    return;
  }

  /**
   * Web から棋譜を取得する。
   * URL を指定した場合は棋譜を置き換え、省略した場合は取得元 URL から再取得して現在の棋譜へマージする。
   * 再取得の場合、取得中に棋譜が置き換わったり canApply が false を返したりしたときは結果を破棄する。
   * @returns 取得した棋譜を反映した場合はその結果、破棄した場合は undefined
   */
  async importRecordFromRemoteURL(
    url?: string,
    option?: { canApply?: () => boolean },
  ): Promise<RemoteRecordImportResult | undefined> {
    const replaceMode = !!url;
    url = url || this._sourceURL;
    if (!url) {
      throw new Error("RecordManager#importRecordFromRemoteURL: source URL is not set");
    }
    const record = this._record;
    const data = await api.loadRemoteTextFile(url);
    if (option?.canApply && !option.canApply()) {
      return;
    }
    if (!replaceMode && (this._record !== record || this._sourceURL !== url)) {
      // 取得中に別の棋譜へ置き換わった場合は結果を破棄する。
      return;
    }
    const recordOrError = this.parseRecordData(data);
    if (recordOrError instanceof Error) {
      throw recordOrError;
    }
    const result = { gameFinished: isGameFinished(recordOrError) };
    if (replaceMode) {
      this.replaceRecord(recordOrError);
      this._sourceURL = url;
      return result;
    }
    // 最終手を選択していた場合は、マージ後も最終手へ移動する。
    const wasLastMove = !this._record.current.next;
    const error = this.mergeRecord(recordOrError);
    if (error) {
      throw error;
    }
    if (wasLastMove) {
      this._record.goto(Number.MAX_SAFE_INTEGER);
    }
    return result;
  }

  /**
   * 棋譜をファイルに保存します。write が成功した場合にのみ保存済みとして扱います。
   * write を待つ間に棋譜が変更された場合は、変更後の内容は保存されていないため未保存のままになります。
   * 同じファイルへの書き込みが重なった場合は、前の書き込みが終わってから write を呼び出します。
   */
  async saveRecordFile(
    path: string,
    opt: ExportOptions & { skipHistory?: boolean },
    write: (data: Uint8Array) => Promise<void>,
  ): Promise<ExportResult> {
    const result = this.exportRecordAsBuffer(path, opt);
    if (result instanceof Error) {
      throw result;
    }
    const revision = this.revision;
    const documentID = this.documentID;
    const saveID = ++this.lastSaveID;
    const previous = writes.get(path);
    let isNewPath = path !== this._recordFilePath;
    const promise = previous
      ? previous.catch(() => {}).then(() => write(result.data))
      : write(result.data);
    writes.set(path, promise);
    this.saving = { revision, promise };
    try {
      await promise;
    } finally {
      if (this.saving?.promise === promise) {
        this.saving = undefined;
      }
      if (writes.get(path) === promise) {
        writes.delete(path);
      }
    }
    if (documentID === this.documentID) {
      isNewPath = path !== this._recordFilePath;
      // 後から始めた保存が先に完了していた場合は、そのパスを維持する。
      if (saveID > this.appliedSaveID) {
        this._recordFilePath = path;
        this.appliedSaveID = saveID;
      }
      if (revision === this.revision) {
        this._unsaved = false;
      }
    }
    if (isNewPath && !opt.skipHistory) {
      api.addRecordFileHistory(path);
    }
    return result;
  }

  exportRecordAsBuffer(path: string, opt: ExportOptions): ExportResult | Error {
    const format = detectRecordFileFormatByPath(path);
    if (!format) {
      return new Error(`${t.unknownFileExtension}: ${path}`);
    }
    return exportRecordAsBuffer(this._record, format, opt);
  }

  private applyPosition(position: ImmutablePosition): void {
    this._record.clear(position);
    this.onChangeDocument();
    this.markAsUnsaved();
    this._recordFilePath = undefined;
    this._hasMillisecondTime = false;
    this.onChangePosition();
  }

  swapNextTurn(): void {
    const position = this.record.position.clone();
    position.setColor(reverseColor(position.color));
    this.applyPosition(position);
  }

  changePosition(change: PositionChange): void {
    const position = this.record.position.clone();
    position.edit(change);
    this.applyPosition(position);
  }

  goForward(): void {
    this._record.goForward();
  }

  goBack(): void {
    this._record.goBack();
  }

  changePly(ply: number): void {
    this._record.goto(ply);
  }

  /**
   * 指定した手数まで戻して以降の指し手を削除し、そこから始まる別の棋譜として扱います。
   */
  restartFromPly(ply: number): void {
    this.saveBackupOnBackground();
    this._record.goto(ply);
    this._record.removeNextMove();
    this.onChangeDocument();
    this.markAsUnsaved();
    this._recordFilePath = undefined;
    this.onUpdateTree();
  }

  changeBranch(index: number): boolean {
    return this._record.switchBranchByIndex(index);
  }

  changeNode(node: ImmutableNode): boolean {
    return this._record.gotoNode(node);
  }

  swapWithNextBranch(): boolean {
    if (this._record.swapWithNextBranch()) {
      this.markAsUnsaved();
      return true;
    }
    return false;
  }

  swapWithPreviousBranch(): boolean {
    if (this._record.swapWithPreviousBranch()) {
      this.markAsUnsaved();
      return true;
    }
    return false;
  }

  resetAllBranchSelection() {
    this._record.resetAllBranchSelection();
  }

  removeCurrentMove(): boolean {
    if (this._record.removeCurrentMove()) {
      this.markAsUnsaved();
      this.onUpdateTree();
      return true;
    }
    return false;
  }

  removeNextMove(): boolean {
    if (this._record.removeNextMove()) {
      this.markAsUnsaved();
      this.onUpdateTree();
      return true;
    }
    return false;
  }

  jumpToBookmark(bookmark: string): boolean {
    return this._record.jumpToBookmark(bookmark);
  }

  updateComment(comment: string): void {
    this._record.current.comment = comment;
    this.markAsUnsaved();
    this.onUpdateComment();
  }

  updateBookmark(bookmark: string): void {
    this._record.current.bookmark = bookmark;
    this.markAsUnsaved();
    this.onUpdateBookmark();
  }

  appendComment(add: string, behavior: CommentBehavior): void {
    if (!add) {
      return;
    }
    const org = this._record.current.comment;
    const sep = this.record.current.comment ? "\n" : "";
    switch (behavior) {
      case CommentBehavior.NONE:
        break;
      case CommentBehavior.INSERT:
        this._record.current.comment = add + sep + org;
        break;
      case CommentBehavior.APPEND:
        this._record.current.comment = org + sep + add;
        break;
      case CommentBehavior.OVERWRITE:
        this._record.current.comment = add;
        break;
    }
    this.markAsUnsaved();
    this.onUpdateComment();
  }

  appendSearchComment(
    type: SearchInfoSenderType,
    format: SearchCommentFormat,
    searchInfo: SearchInfo,
    behavior: CommentBehavior,
    options?: {
      header?: string;
      engineName?: string;
    },
  ): void {
    let comment: string;
    switch (format) {
      case SearchCommentFormat.SHOGIHOME:
        comment = buildSearchComment(this.record.position, type, searchInfo, options);
        break;
      case SearchCommentFormat.FLOODGATE:
        comment = buildFloodgateSearchComment(searchInfo);
        break;
      case SearchCommentFormat.CSA3:
        comment = buildCSA3SearchComment(searchInfo);
        break;
      case SearchCommentFormat.SHOGIGUI:
        comment = buildShogiGUISearchComment(type, searchInfo);
        break;
    }
    if (options?.header) {
      comment = options.header + "\n" + comment;
    }
    this.appendComment(comment, behavior);
    this.markAsUnsaved();
  }

  get inCommentPVs(): Move[][] {
    return getPVsFromSearchComment(this.record.position, this.record.current.comment);
  }

  setGameStartMetadata(metadata: GameStartMetadata): void {
    if (metadata.gameTitle) {
      this._record.metadata.setStandardMetadata(RecordMetadataKey.TITLE, metadata.gameTitle);
    }
    if (metadata.blackName) {
      this._record.metadata.setStandardMetadata(RecordMetadataKey.BLACK_NAME, metadata.blackName);
    }
    if (metadata.whiteName) {
      this._record.metadata.setStandardMetadata(RecordMetadataKey.WHITE_NAME, metadata.whiteName);
    }
    this._record.metadata.setStandardMetadata(RecordMetadataKey.DATE, getDateString());
    this._record.metadata.setStandardMetadata(
      RecordMetadataKey.START_DATETIME,
      getDateTimeString(),
    );
    const useCSAV3Time = metadata.blackTimeLimit.increment || metadata.whiteTimeLimit.increment;
    const formatTimeLimit = useCSAV3Time ? formatTimeLimitCSAV3 : formatTimeLimitCSAV2;
    const blackTime = formatTimeLimit(metadata.blackTimeLimit);
    const whiteTime = formatTimeLimit(metadata.whiteTimeLimit);
    if (blackTime === whiteTime) {
      this._record.metadata.setStandardMetadata(RecordMetadataKey.TIME_LIMIT, blackTime);
    } else {
      this._record.metadata.setStandardMetadata(RecordMetadataKey.BLACK_TIME_LIMIT, blackTime);
      this._record.metadata.setStandardMetadata(RecordMetadataKey.WHITE_TIME_LIMIT, whiteTime);
    }
    this.markAsUnsaved();
  }

  setGameEndMetadata(): void {
    this._record.metadata.setStandardMetadata(RecordMetadataKey.END_DATETIME, getDateTimeString());
    this.markAsUnsaved();
  }

  updateSearchInfo(type: SearchInfoSenderType, searchInfo: SearchInfo): void {
    const data = (this.record.current.customData || {}) as RecordCustomData;
    switch (type) {
      case SearchInfoSenderType.PLAYER:
        data.playerSearchInfo = searchInfo;
        break;
      case SearchInfoSenderType.OPPONENT:
        data.opponentSearchInfo = searchInfo;
        break;
      case SearchInfoSenderType.RESEARCHER:
        if ((searchInfo.depth || 0) >= (data.researchInfo?.depth || 0)) {
          data.researchInfo = searchInfo;
        }
        break;
      case SearchInfoSenderType.RESEARCHER_2:
        if ((searchInfo.depth || 0) >= (data.researchInfo2?.depth || 0)) {
          data.researchInfo2 = searchInfo;
        }
        break;
      case SearchInfoSenderType.RESEARCHER_3:
        if ((searchInfo.depth || 0) >= (data.researchInfo3?.depth || 0)) {
          data.researchInfo3 = searchInfo;
        }
        break;
      case SearchInfoSenderType.RESEARCHER_4:
        if ((searchInfo.depth || 0) >= (data.researchInfo4?.depth || 0)) {
          data.researchInfo4 = searchInfo;
        }
        break;
    }
    this._record.current.customData = data;
    this.onUpdateCustomData();
  }

  appendMove(params: AppendMoveParams): boolean {
    const ok = this._record.append(params.move, params.moveOption);
    if (!ok) {
      return false;
    }
    if (params.elapsedMs !== undefined) {
      this._record.current.setElapsedMs(params.elapsedMs);
      if (isMillisecondTime(params.elapsedMs)) {
        this._hasMillisecondTime = true;
      }
    }
    this.markAsUnsaved();
    return true;
  }

  appendMovesSilently(moves: Move[], opt?: DoMoveOption): number {
    this.unbindChangePositionHandler();
    try {
      let n = 0;
      const ply = this._record.current.ply;
      for (const move of moves) {
        if (!this._record.append(move, opt)) {
          break;
        }
        n++;
      }
      this._record.goto(ply);
      this.markAsUnsaved();
      this.onUpdateTree();
      return n;
    } finally {
      this.bindRecordHandlers();
    }
  }

  mergeRecord(record: ImmutableRecord): Error | undefined {
    if (this._record.initialPosition.sfen !== record.initialPosition.sfen) {
      return new Error(t.failedToMergeRecordWithDifferentInitialPosition);
    }
    this._record.merge(record);
    this.markAsUnsaved();
    this._hasMillisecondTime ||= containsMillisecondTime(record);
    restoreCustomData(this._record);
    this.onUpdateTree();
  }

  mergeRecordIntoCurrent(record: ImmutableRecord): Error | undefined {
    if (this._record.position.color !== record.initialPosition.color) {
      return new Error(t.failedToMergeRecordWithDifferentTurn);
    }
    const { successCount, skipCount } = this._record.mergeIntoCurrentPosition(record);
    this.markAsUnsaved();
    this._hasMillisecondTime ||= containsMillisecondTime(record);
    restoreCustomData(this._record);
    this.onUpdateTree();
    if (skipCount > 0) {
      return new Error(t.skippedMovesInMerge(skipCount, successCount + skipCount));
    }
  }

  updateStandardMetadata(update: { key: RecordMetadataKey; value: string }): void {
    this._record.metadata.setStandardMetadata(update.key, update.value);
    this.markAsUnsaved();
  }

  on(event: "changePosition", handler: () => void): this;
  on(event: "updateTree", handler: () => void): this;
  on(event: "updateComment", handler: () => void): this;
  on(event: "updateCustomData", handler: () => void): this;
  on(event: "updateBookmark", handler: () => void): this;
  on(event: "backup", handler: BackupHandler): this;
  on(event: string, handler: unknown): this {
    switch (event) {
      case "changePosition":
        this.changePositionHandler = handler as () => void;
        break;
      case "updateTree":
        this.updateTreeHandler = handler as () => void;
        break;
      case "updateComment":
        this.updateCommentHandler = handler as () => void;
        break;
      case "updateBookmark":
        this.updateBookmarkHandler = handler as () => void;
        break;
      case "updateCustomData":
        this.updateCustomDataHandler = handler as () => void;
        break;
      case "backup":
        this.backupHandler = handler as BackupHandler;
        break;
    }
    return this;
  }

  private onChangePosition() {
    if (this.changePositionHandler) {
      this.changePositionHandler();
    }
  }

  private onUpdateTree() {
    if (this.updateTreeHandler) {
      this.updateTreeHandler();
    }
  }

  private onUpdateComment() {
    if (this.updateCommentHandler) {
      this.updateCommentHandler();
    }
  }

  private onUpdateBookmark() {
    if (this.updateBookmarkHandler) {
      this.updateBookmarkHandler();
    }
  }

  private onUpdateCustomData() {
    if (this.updateCustomDataHandler) {
      this.updateCustomDataHandler();
    }
  }

  private onBackup(): BackupOptions | null | void {
    return this.backupHandler ? this.backupHandler() : null;
  }

  private resetPositionCounts(): void {
    this._positionCounts.clear();
    this._record.forEach((node) => {
      this.addPositionCount(node);
    });
  }

  private isPositionCountTarget(node: ImmutableNode): boolean {
    // 「投了」や「中断」を含めると直前の局面と重複登録になってしまうので除外する。
    return node.ply === 0 || node.move instanceof Move;
  }

  private addPositionCount(node: ImmutableNode) {
    if (!this.isPositionCountTarget(node)) {
      return;
    }
    const old = this._positionCounts.get(node.sfen) || 0;
    this._positionCounts.set(node.sfen, old + 1);
  }

  private reducePositionCount(node: ImmutableNode) {
    if (!this.isPositionCountTarget(node)) {
      return;
    }
    const old = this._positionCounts.get(node.sfen) || 0;
    if (old > 1) {
      this._positionCounts.set(node.sfen, old - 1);
    } else {
      this._positionCounts.delete(node.sfen);
    }
  }

  private bindRecordHandlers(): void {
    this._record.on("changePosition", this.onChangePosition.bind(this));
    this._record.on("clear", this.resetPositionCounts.bind(this));
    this._record.on("addNode", (node) => {
      this.addPositionCount(node);
    });
    this._record.on("removeNode", (node) => {
      this.reducePositionCount(node);
    });
  }

  private unbindChangePositionHandler(): void {
    this._record.on("changePosition", () => {
      /* noop */
    });
  }
}
