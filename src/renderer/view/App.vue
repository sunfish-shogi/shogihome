<template>
  <div
    class="root full"
    :class="[appSettings.thema, dialogPosition, dialogBackdrop]"
    :style="style"
  >
    <!-- Main Contents -->
    <MobileLayout v-if="isMobileWebApp()" />
    <CustomLayout v-else-if="store.customLayout" :profile="store.customLayout" />
    <StandardLayout v-else class="full" />

    <!-- Dialogs -->
    <BusyMessage v-if="busyState.isBusy" />
    <InfoMessage v-if="messageStore.hasMessage" />
    <ErrorMessage v-if="errorStore.hasError" />
    <ConfirmDialog v-if="confirmation.message" />
    <GameDialog v-if="store.appState === AppState.GAME_DIALOG" />
    <CSAGameDialog v-if="store.appState === AppState.CSA_GAME_DIALOG" />
    <AnalysisDialog v-if="store.appState === AppState.ANALYSIS_DIALOG" />
    <MateSearchDialog v-if="store.appState === AppState.MATE_SEARCH_DIALOG" />
    <USIEngineManagementDialog v-if="store.appState === AppState.USI_ENGINES_DIALOG" />
    <RecordFileHistoryDialog v-if="store.appState === AppState.RECORD_FILE_HISTORY_DIALOG" />
    <BatchConversionDialog v-if="store.appState === AppState.BATCH_CONVERSION_DIALOG" />
    <RecordIndexDialog v-if="store.appState === AppState.RECORD_INDEX_DIALOG" />
    <PositionImageExportDialog v-if="store.appState === AppState.EXPORT_POSITION_IMAGE_DIALOG" />
    <AppSettingsDialog v-if="store.isAppSettingsDialogVisible" />
    <LicenseDialog v-if="store.isLicenseDialogVisible" />
    <PasteDialog v-if="store.appState === AppState.PASTE_DIALOG" />
    <LaunchUSIEngineDialog v-if="store.appState === AppState.LAUNCH_USI_ENGINE_DIALOG" />
    <ConnectToCSAServerDialog v-if="store.appState === AppState.CONNECT_TO_CSA_SERVER_DIALOG" />
    <LoadRemoteFileDialog v-if="store.appState === AppState.LOAD_REMOTE_FILE_DIALOG" />
    <ShareDialog v-if="store.appState === AppState.SHARE_DIALOG" />
    <AddBookMovesDialog v-if="store.appState === AppState.ADD_BOOK_MOVES_DIALOG" />
    <ResetBookDialog v-if="store.appState === AppState.RESET_BOOK_DIALOG" />
    <BookPropertiesDialog v-if="store.appState === AppState.BOOK_PROPERTIES_DIALOG" />
    <MobilePositionEditingDialog
      v-if="store.appState === AppState.POSITION_EDITING_DIALOG && isMobileWebApp()"
    />
    <PositionEditingDialog v-else-if="store.appState === AppState.POSITION_EDITING_DIALOG" />
    <ResearchDialog v-if="store.researchState === ResearchState.STARTUP_DIALOG" />
    <SearchDuplicatePositionsDialog
      v-if="store.appState === AppState.SEARCH_DUPLICATE_POSITIONS_DIALOG"
      @close="store.destroyModalDialog()"
    />
    <ElapsedTimeChartDialog v-if="store.appState === AppState.ELAPSED_TIME_CHART_DIALOG" />
    <NextMoveGenerationDialog v-if="store.appState === AppState.NEXT_MOVE_GENERATION_DIALOG" />
    <NextMoveGenerationProgressDialog v-if="store.appState === AppState.NEXT_MOVE_GENERATION" />
    <MobileNextMoveQuizDialog
      v-if="nextMoveQuiz.visible && isMobileWebApp()"
      @close="nextMoveQuiz.hide()"
    />
    <NextMoveQuizDialog v-else-if="nextMoveQuiz.visible" @close="nextMoveQuiz.hide()" />
    <CSAGameReadyDialog
      v-if="
        store.csaGameState === CSAGameState.PLAYER_SETUP ||
        store.csaGameState === CSAGameState.WAITING_LOGIN ||
        store.csaGameState === CSAGameState.READY ||
        store.csaGameState === CSAGameState.LOGIN_RETRY_INTERVAL
      "
    />
    <MobilePVPreviewDialog
      v-if="store.pvPreview && isMobileWebApp()"
      :position="store.pvPreview.position"
      :name="store.pvPreview.engineName"
      :multi-pv="store.pvPreview.multiPV"
      :depth="store.pvPreview.depth"
      :selective-depth="store.pvPreview.selectiveDepth"
      :score="store.pvPreview.score"
      :mate="store.pvPreview.mate"
      :lower-bound="store.pvPreview.lowerBound"
      :upper-bound="store.pvPreview.upperBound"
      :pv="store.pvPreview.pv"
      :flip="store.pvPreview.flip"
      @close="store.closePVPreviewDialog()"
    />
    <PVPreviewDialog
      v-else-if="store.pvPreview"
      :position="store.pvPreview.position"
      :name="store.pvPreview.engineName"
      :multi-pv="store.pvPreview.multiPV"
      :depth="store.pvPreview.depth"
      :selective-depth="store.pvPreview.selectiveDepth"
      :score="store.pvPreview.score"
      :mate="store.pvPreview.mate"
      :lower-bound="store.pvPreview.lowerBound"
      :upper-bound="store.pvPreview.upperBound"
      :pv="store.pvPreview.pv"
      :flip="store.pvPreview.flip"
      @close="store.closePVPreviewDialog()"
    />
    <ParallelGameViewer v-if="store.appState === AppState.PARALLEL_GAME" />
    <!-- アプリ内通知 -->
    <NotificationOverlay />
    <!-- PCブラウザの場合のみライセンスへの遷移が無いので、画面の隅にボタンを表示する。 -->
    <button v-if="!isNative() && !isMobileWebApp()" class="copyright" @click="openCopyright">
      &copy;
    </button>
    <!-- copy/paste イベントを拾えない問題があるので隠しボタンを置いて google/hotkey でイベントを受け取る。 -->
    <!-- https://github.com/sunfish-shogi/shogihome/issues/1114 -->
    <div ref="clipboard" hidden>
      <button data-hotkey="Mod+c" @click="onCopy"></button>
      <button data-hotkey="Mod+b" @click="onCopyBoard"></button>
      <button data-hotkey="Mod+v" @click="onPaste"></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import StandardLayout from "@/renderer/view/main/StandardLayout.vue";
import GameDialog from "@/renderer/view/dialog/GameDialog.vue";
import CSAGameDialog from "@/renderer/view/dialog/CSAGameDialog.vue";
import ResearchDialog from "@/renderer/view/dialog/ResearchDialog.vue";
import USIEngineManagementDialog from "@/renderer/view/dialog/USIEngineManagementDialog.vue";
import PositionImageExportDialog from "@/renderer/view/dialog/PositionImageExportDialog.vue";
import AppSettingsDialog from "@/renderer/view/dialog/AppSettingsDialog.vue";
import LicenseDialog from "@/renderer/view/dialog/LicenseDialog.vue";
import PasteDialog from "@/renderer/view/dialog/PasteDialog.vue";
import BusyMessage from "@/renderer/view/dialog/BusyMessage.vue";
import ConfirmDialog from "@/renderer/view/dialog/ConfirmDialog.vue";
import InfoMessage from "@/renderer/view/dialog/InfoMessage.vue";
import ErrorMessage from "@/renderer/view/dialog/ErrorMessage.vue";
import { useStore } from "@/renderer/store";
import { AppState, ResearchState } from "@/common/control/state.js";
import AnalysisDialog from "@/renderer/view/dialog/AnalysisDialog.vue";
import CSAGameReadyDialog from "@/renderer/view/dialog/CSAGameReadyDialog.vue";
import { CSAGameState } from "@/renderer/game/csa";
import { useAppSettings } from "@/renderer/store/settings";
import { BackgroundImageType } from "@/common/settings/app";
import MateSearchDialog from "./dialog/MateSearchDialog.vue";
import PVPreviewDialog from "./dialog/PVPreviewDialog.vue";
import MobilePVPreviewDialog from "./dialog/MobilePVPreviewDialog.vue";
import RecordFileHistoryDialog from "./dialog/RecordFileHistoryDialog.vue";
import BatchConversionDialog from "./dialog/BatchConversionDialog.vue";
import RecordIndexDialog from "./dialog/RecordIndexDialog.vue";
import LaunchUSIEngineDialog from "./dialog/LaunchUSIEngineDialog.vue";
import ConnectToCSAServerDialog from "./dialog/ConnectToCSAServerDialog.vue";
import PositionEditingDialog from "./dialog/PositionEditingDialog.vue";
import MobilePositionEditingDialog from "./dialog/MobilePositionEditingDialog.vue";
import LoadRemoteFileDialog from "./dialog/LoadRemoteFileDialog.vue";
import ShareDialog from "./dialog/ShareDialog.vue";
import AddBookMovesDialog from "./dialog/AddBookMovesDialog.vue";
import ResetBookDialog from "./dialog/ResetBookDialog.vue";
import BookPropertiesDialog from "./dialog/BookPropertiesDialog.vue";
import SearchDuplicatePositionsDialog from "./dialog/SearchDuplicatePositionsDialog.vue";
import ElapsedTimeChartDialog from "./dialog/ElapsedTimeChartDialog.vue";
import NextMoveGenerationDialog from "./dialog/NextMoveGenerationDialog.vue";
import NextMoveGenerationProgressDialog from "./dialog/NextMoveGenerationProgressDialog.vue";
import NextMoveQuizDialog from "./dialog/NextMoveQuizDialog.vue";
import MobileNextMoveQuizDialog from "./dialog/MobileNextMoveQuizDialog.vue";
import ParallelGameViewer from "./dialog/ParallelGameViewer.vue";
import NotificationOverlay from "./overlay/NotificationOverlay.vue";
import { useBusyState } from "@/renderer/store/busy";
import { useMessageStore } from "@/renderer/store/message";
import { useErrorStore } from "@/renderer/store/error";
import { useConfirmationStore } from "@/renderer/store/confirm";
import { useNextMoveQuizStore } from "@/renderer/store/nextmove";
import CustomLayout from "./main/CustomLayout.vue";
import MobileLayout from "./main/MobileLayout.vue";
import api, { isMobileWebApp, isNative } from "@/renderer/ipc/api";
import { openCopyright } from "@/renderer/helpers/copyright";
import { installHotKeyForMainWindow } from "@/renderer/devices/hotkey";
import { DialogPosition } from "@/common/settings/layout";
import { fileURLToCustomSchemeURL } from "@/common/url";

const clipboard = ref();
const appSettings = useAppSettings();
const store = useStore();
const messageStore = useMessageStore();
const errorStore = useErrorStore();
const busyState = useBusyState();
const confirmation = useConfirmationStore();
const nextMoveQuiz = useNextMoveQuizStore();

const onCopy = () => {
  store.copyRecordKIF();
};

const onCopyBoard = () => {
  store.copyBoardSFEN();
};

const onPaste = () => {
  store.showPasteDialog();
};

onMounted(() => {
  installHotKeyForMainWindow(clipboard.value);
  const body = document.getElementsByTagName("body")[0];
  body.addEventListener("dragover", (event: DragEvent) => {
    event.preventDefault();
  });
  body.addEventListener("drop", (event: DragEvent) => {
    if (event.dataTransfer && event.dataTransfer.files[0]) {
      const path = api.getPathForFile(event.dataTransfer.files[0]);
      store.openRecord(path);
    }
    event.preventDefault();
  });
});

const dialogPosition = computed(() =>
  !store.customLayout?.dialogPosition || store.customLayout.dialogPosition === DialogPosition.CENTER
    ? "dialog-position-center"
    : store.customLayout.dialogPosition === DialogPosition.LEFT
      ? "dialog-position-left"
      : "dialog-position-right",
);

const dialogBackdrop = computed(() =>
  !store.customLayout || store.customLayout.dialogBackdrop
    ? "dialog-backdrop"
    : "dialog-no-backdrop",
);

const style = computed(() => {
  const style: { [key: string]: string } = {};
  if (
    appSettings.backgroundImageType !== BackgroundImageType.NONE &&
    appSettings.backgroundImageFileURL
  ) {
    let size = "";
    switch (appSettings.backgroundImageType) {
      case BackgroundImageType.COVER:
        size = "cover";
        break;
      case BackgroundImageType.CONTAIN:
        size = "contain";
        break;
      case BackgroundImageType.TILE:
        size = "auto";
        break;
    }
    style["background-image"] =
      `url("${fileURLToCustomSchemeURL(appSettings.backgroundImageFileURL)}")`;
    style["background-size"] = size;
  }
  if (store.customLayout?.backgroundColor) {
    style["background-color"] = store.customLayout.backgroundColor;
  }
  return style;
});
</script>

<style scoped>
.root {
  color: var(--main-color);
  background-color: var(--main-bg-color);
}
button.copyright {
  display: inline-block;
  position: absolute;
  z-index: 1000;
  right: 0;
  bottom: 0;
  height: 30px;
  width: 30px;
  font-size: 100%;
}
</style>
