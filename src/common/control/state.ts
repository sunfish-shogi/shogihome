export enum AppState {
  NORMAL = "normal",
  PASTE_DIALOG = "pasteDialog",
  POSITION_EDITING_DIALOG = "positionEditingDialog",
  EXPORT_POSITION_IMAGE_DIALOG = "exportBoardImageDialog",
  GAME_DIALOG = "gameDialog",
  GAME = "game",
  PARALLEL_GAME = "parallelGame",
  CSA_GAME_DIALOG = "csaGameDialog",
  CSA_GAME = "csaGame",
  ANALYSIS = "analysis",
  ANALYSIS_DIALOG = "analysisDialog",
  BATCH_ANALYSIS = "batchAnalysis",
  MATE_SEARCH = "mateSearch",
  MATE_SEARCH_DIALOG = "mateSearchDialog",
  USI_ENGINES_DIALOG = "usiEnginesDialog",
  RECORD_FILE_HISTORY_DIALOG = "recordFileHistoryDialog",
  BATCH_CONVERSION_DIALOG = "batchConversionDialog",
  RECORD_INDEX_DIALOG = "recordIndexDialog",
  LAUNCH_USI_ENGINE_DIALOG = "launchUsiEngineDialog",
  CONNECT_TO_CSA_SERVER_DIALOG = "connectToCsaServerDialog",
  LOAD_REMOTE_FILE_DIALOG = "loadRemoteFileDialog",
  SHARE_DIALOG = "shareDialog",
  ADD_BOOK_MOVES_DIALOG = "addBookMovesDialog",
  RESET_BOOK_DIALOG = "resetBookDialog",
  BOOK_PROPERTIES_DIALOG = "bookPropertiesDialog",
  SEARCH_DUPLICATE_POSITIONS_DIALOG = "searchDuplicatePositionsDialog",
  ELAPSED_TIME_CHART_DIALOG = "elapsedTimeChartDialog",
  NEXT_MOVE_GENERATION_DIALOG = "nextMoveGenerationDialog",
  NEXT_MOVE_GENERATION = "nextMoveGeneration",
}

export enum ResearchState {
  IDLE = "idle",
  STARTUP_DIALOG = "startupDialog",
  RUNNING = "running",
}

/**
 * 各 AppState でエンジンを使うかどうか (棋譜インデクスの自動更新を一時停止するために使う。specs/record-index.md)。
 * AppState に値を追加したときに判断を漏らさないよう、全ての値を列挙する (列挙が足りないと型エラーになる)。
 */
const engineBusyAppStates: Record<AppState, boolean> = {
  [AppState.NORMAL]: false,
  [AppState.PASTE_DIALOG]: false,
  [AppState.POSITION_EDITING_DIALOG]: false,
  [AppState.EXPORT_POSITION_IMAGE_DIALOG]: false,
  [AppState.GAME_DIALOG]: false,
  [AppState.GAME]: true,
  [AppState.PARALLEL_GAME]: true,
  [AppState.CSA_GAME_DIALOG]: false,
  [AppState.CSA_GAME]: true,
  [AppState.ANALYSIS]: true,
  [AppState.ANALYSIS_DIALOG]: false,
  [AppState.BATCH_ANALYSIS]: true,
  [AppState.MATE_SEARCH]: true,
  [AppState.MATE_SEARCH_DIALOG]: false,
  [AppState.USI_ENGINES_DIALOG]: false,
  [AppState.RECORD_FILE_HISTORY_DIALOG]: false,
  [AppState.BATCH_CONVERSION_DIALOG]: false,
  [AppState.RECORD_INDEX_DIALOG]: false,
  [AppState.LAUNCH_USI_ENGINE_DIALOG]: false,
  [AppState.CONNECT_TO_CSA_SERVER_DIALOG]: false,
  [AppState.LOAD_REMOTE_FILE_DIALOG]: false,
  [AppState.SHARE_DIALOG]: false,
  [AppState.ADD_BOOK_MOVES_DIALOG]: false,
  [AppState.RESET_BOOK_DIALOG]: false,
  [AppState.BOOK_PROPERTIES_DIALOG]: false,
  [AppState.SEARCH_DUPLICATE_POSITIONS_DIALOG]: false,
  [AppState.ELAPSED_TIME_CHART_DIALOG]: false,
  [AppState.NEXT_MOVE_GENERATION_DIALOG]: false,
  [AppState.NEXT_MOVE_GENERATION]: true,
};

/** 各 ResearchState でエンジンを使うかどうか (engineBusyAppStates と同じく全ての値を列挙する) */
const engineBusyResearchStates: Record<ResearchState, boolean> = {
  [ResearchState.IDLE]: false,
  [ResearchState.STARTUP_DIALOG]: false,
  [ResearchState.RUNNING]: true,
};

/** エンジンを使っている状態かどうか */
export function isEngineBusy(appState: AppState, researchState: ResearchState): boolean {
  return engineBusyAppStates[appState] || engineBusyResearchStates[researchState];
}
