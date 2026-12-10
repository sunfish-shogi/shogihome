<template>
  <DialogFrame limited @cancel="cancel">
    <div class="title">{{ t.appSettings }}</div>
    <div class="tab-selector">
      <HorizontalSelector v-model:value="selectedTab" :items="tabItems" tab />
    </div>
    <!-- 表示 -->
    <div v-show="selectedTab === 'view'" class="scroll settings">
      <!-- 言語 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.language }}</div>
        <HorizontalSelector
          v-model:value="update.language"
          class="selector"
          :items="[
            { label: '日本語', value: Language.JA },
            { label: 'English', value: Language.EN },
            { label: '繁體中文', value: Language.ZH_TW },
            { label: 'Tiếng Việt', value: Language.VI },
          ]"
        />
      </div>
      <div class="form-group warning">
        <div class="note">
          {{ t.translationHelpNeeded }}
          {{ t.translationHelpNeeded != en.translationHelpNeeded ? en.translationHelpNeeded : "" }}
        </div>
        <div class="note">
          {{ t.restartRequiredAfterLocaleChange }}
          {{
            t.restartRequiredAfterLocaleChange != en.restartRequiredAfterLocaleChange
              ? en.restartRequiredAfterLocaleChange
              : ""
          }}
        </div>
      </div>
      <!-- テーマ -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.theme }}</div>
        <HorizontalSelector
          v-model:value="update.thema"
          class="selector"
          :items="[
            { label: t.green, value: Thema.STANDARD },
            { label: t.cherryBlossom, value: Thema.CHERRY_BLOSSOM },
            { label: t.autumn, value: Thema.AUTUMN },
            { label: t.snow, value: Thema.SNOW },
            { label: t.classic, value: Thema.CLASSIC },
            { label: t.beige, value: Thema.BEIGE },
            { label: t.darkGreen, value: Thema.DARK_GREEN },
            { label: t.dark, value: Thema.DARK },
          ]"
        />
      </div>
      <!-- 背景画像 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.backgroundImage }}</div>
        <HorizontalSelector
          v-model:value="update.backgroundImageType"
          class="selector"
          :items="[
            { label: t.none, value: BackgroundImageType.NONE },
            { label: t.bgCover, value: BackgroundImageType.COVER },
            { label: t.bgContain, value: BackgroundImageType.CONTAIN },
            { label: t.bgTile, value: BackgroundImageType.TILE },
          ]"
        />
      </div>
      <div v-show="update.backgroundImageType !== BackgroundImageType.NONE" class="form-item">
        <div class="form-item-label-wide"></div>
        <ImageSelector
          class="image-selector"
          :default-url="update.backgroundImageFileURL"
          @select="(url: string) => (update.backgroundImageFileURL = url)"
        />
      </div>
      <!-- 盤レイアウト -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.boardLayout }}</div>
        <HorizontalSelector
          v-model:value="update.boardLayoutType"
          class="selector"
          :items="[
            { label: t.standard, value: BoardLayoutType.STANDARD },
            { label: t.compact, value: BoardLayoutType.COMPACT },
            { label: t.portrait, value: BoardLayoutType.PORTRAIT },
            { label: t.portraitSquare, value: BoardLayoutType.PORTRAIT_SQUARE },
          ]"
        />
      </div>
      <!-- 駒画像 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.piece }}</div>
        <HorizontalSelector
          v-model:value="update.pieceImage"
          class="selector"
          :items="
            [
              { label: t.singleKanjiPiece, value: PieceImageType.HITOMOJI },
              { label: t.singleKanjiWoodPiece, value: PieceImageType.HITOMOJI_WOOD },
              { label: t.singleKanjiGothicPiece, value: PieceImageType.HITOMOJI_GOTHIC },
              { label: t.singleKanjiDarkPiece, value: PieceImageType.HITOMOJI_DARK },
              {
                label: t.singleKanjiGothicDarkPiece,
                value: PieceImageType.HITOMOJI_GOTHIC_DARK,
              },
              { label: t.twoKanjiPiece, value: PieceImageType.FUTAMOJI },
              { label: t.customImage, value: PieceImageType.CUSTOM_IMAGE },
            ].filter((item) => !isMobileWebApp() || item.value !== PieceImageType.CUSTOM_IMAGE)
          "
        />
        <div
          v-show="update.pieceImage === PieceImageType.CUSTOM_IMAGE"
          ref="pieceImageSelector"
          class="form-item"
        >
          <div class="form-item-label-wide"></div>
          <ImageSelector
            class="image-selector"
            :type="CustomImageType.PIECE"
            :default-url="update.pieceImageFileURL"
            @select="(url: string) => (update.pieceImageFileURL = url)"
          />
        </div>
        <div v-show="update.pieceImage === PieceImageType.CUSTOM_IMAGE" class="form-item">
          <div class="form-item-label-wide"></div>
          <ToggleButton
            v-model:value="update.deletePieceImageMargin"
            :label="t.imageHasMarginsRemoveForLargerDisplay"
          />
        </div>
      </div>
      <!-- 盤画像 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.board }}</div>
        <HorizontalSelector
          v-model:value="update.boardImage"
          class="selector"
          :items="
            [
              { label: t.lightWoodyTexture(1), value: BoardImageType.LIGHT },
              { label: t.lightWoodyTexture(2), value: BoardImageType.LIGHT2 },
              { label: t.lightWoodyTexture(3), value: BoardImageType.LIGHT3 },
              { label: t.warmWoodTexture(1), value: BoardImageType.WARM },
              { label: t.warmWoodTexture(2), value: BoardImageType.WARM2 },
              { label: t.resin, value: BoardImageType.RESIN },
              { label: t.resin + '2', value: BoardImageType.RESIN2 },
              { label: t.resin + '3', value: BoardImageType.RESIN3 },
              { label: t.green, value: BoardImageType.GREEN },
              { label: t.cherryBlossom, value: BoardImageType.CHERRY_BLOSSOM },
              { label: t.autumn, value: BoardImageType.AUTUMN },
              { label: t.snow, value: BoardImageType.SNOW },
              { label: t.darkGreen, value: BoardImageType.DARK_GREEN },
              { label: t.dark, value: BoardImageType.DARK },
              { label: t.selectColor, value: BoardImageType.CUSTOM_COLOR },
              { label: t.customImage, value: BoardImageType.CUSTOM_IMAGE },
            ].filter((item) => !isMobileWebApp() || item.value !== BoardImageType.CUSTOM_IMAGE)
          "
        />
      </div>
      <div v-show="update.boardImage === BoardImageType.CUSTOM_COLOR" class="form-item">
        <div class="form-item-label-wide"></div>
        <input v-model="update.boardColor" class="color-selector" type="color" />
      </div>
      <div v-show="update.boardImage === BoardImageType.CUSTOM_IMAGE" class="form-item">
        <div class="form-item-label-wide"></div>
        <ImageSelector
          class="image-selector"
          :default-url="update.boardImageFileURL"
          @select="(url: string) => (update.boardImageFileURL = url)"
        />
      </div>
      <!-- マス目 -->
      <div class="form-item">
        <div class="form-item-label-wide">マス目</div>
        <ToggleButton
          v-once
          :value="!!update.boardGridColor"
          :label="t.selectColor"
          @update:value="(value) => (update.boardGridColor = value ? 'black' : null)"
        />
        <input
          v-show="update.boardGridColor"
          v-model="update.boardGridColor"
          class="color-selector"
          type="color"
        />
      </div>
      <!-- 駒台画像 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.pieceStand }}</div>
        <HorizontalSelector
          v-model:value="update.pieceStandImage"
          class="selector"
          :items="
            [
              { label: t.standard, value: PieceStandImageType.STANDARD },
              { label: t.woodTexture, value: PieceStandImageType.DARK_WOOD },
              { label: t.green, value: PieceStandImageType.GREEN },
              { label: t.cherryBlossom, value: PieceStandImageType.CHERRY_BLOSSOM },
              { label: t.autumn, value: PieceStandImageType.AUTUMN },
              { label: t.snow, value: PieceStandImageType.SNOW },
              { label: t.darkGreen, value: PieceStandImageType.DARK_GREEN },
              { label: t.dark, value: PieceStandImageType.DARK },
              { label: t.selectColor, value: PieceStandImageType.CUSTOM_COLOR },
              { label: t.customImage, value: PieceStandImageType.CUSTOM_IMAGE },
            ].filter((item) => !isMobileWebApp() || item.value !== PieceStandImageType.CUSTOM_IMAGE)
          "
        />
      </div>
      <div v-show="update.pieceStandImage === PieceStandImageType.CUSTOM_COLOR" class="form-item">
        <div class="form-item-label-wide"></div>
        <input v-model="update.pieceStandColor" class="color-selector" type="color" />
      </div>
      <div v-show="update.pieceStandImage === PieceStandImageType.CUSTOM_IMAGE" class="form-item">
        <div class="form-item-label-wide"></div>
        <ImageSelector
          class="image-selector"
          :default-url="update.pieceStandImageFileURL"
          @select="(url: string) => (update.pieceStandImageFileURL = url)"
        />
      </div>
      <!-- 持ち駒の並び順 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.handPieceOrder }}</div>
        <HorizontalSelector
          v-model:value="update.handPieceOrder"
          class="selector"
          :items="[
            { label: t.rookGoldKnightToLeft, value: HandPieceOrder.STRONGER_TO_LEFT },
            { label: t.rookGoldKnightToRight, value: HandPieceOrder.STRONGER_TO_RIGHT },
          ]"
        />
      </div>
      <!-- 透過表示 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.transparent }}</div>
        <ToggleButton v-model:value="update.enableTransparent" />
      </div>
      <!-- 盤の不透明度 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.boardOpacity }}</div>
        <input
          v-model.number="update.boardOpacity"
          :readonly="!update.enableTransparent"
          type="number"
          max="100"
          min="0"
        />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 駒台の不透明度 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.pieceStandOpacity }}</div>
        <input
          v-model.number="update.pieceStandOpacity"
          :readonly="!update.enableTransparent"
          type="number"
          max="100"
          min="0"
        />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 棋譜の不透明度 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.recordOpacity }}</div>
        <input
          v-model.number="update.recordOpacity"
          :readonly="!update.enableTransparent"
          type="number"
          max="100"
          min="0"
        />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 段・筋の表示 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.showFileAndRank }}
        </div>
        <ToggleButton
          v-once
          :value="update.boardLabelType != BoardLabelType.NONE"
          @update:value="
            (checked: boolean) =>
              (update.boardLabelType = checked ? BoardLabelType.STANDARD : BoardLabelType.NONE)
          "
        />
      </div>
      <!-- 左コントロールの表示 -->
      <div v-if="isNative()" class="form-item">
        <div class="form-item-label-wide">
          {{ t.showLeftControls }}
        </div>
        <ToggleButton
          v-once
          :value="update.leftSideControlType != LeftSideControlType.NONE"
          @update:value="
            (checked: boolean) =>
              (update.leftSideControlType = checked
                ? LeftSideControlType.STANDARD
                : LeftSideControlType.NONE)
          "
        />
      </div>
      <!-- 右コントロールの表示 -->
      <div v-if="isNative()" class="form-item">
        <div class="form-item-label-wide">
          {{ t.showRightControls }}
        </div>
        <ToggleButton
          v-once
          :value="update.rightSideControlType != RightSideControlType.NONE"
          @update:value="
            (checked: boolean) =>
              (update.rightSideControlType = checked
                ? RightSideControlType.STANDARD
                : RightSideControlType.NONE)
          "
        />
      </div>
      <!-- タブビューの形式 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.tabViewStyle }}</div>
        <HorizontalSelector
          v-model:value="update.tabPaneType"
          class="selector"
          :items="[
            { label: t.oneColumn, value: TabPaneType.SINGLE },
            { label: t.twoColumns, value: TabPaneType.DOUBLE },
            { label: `${t.twoColumns} v2`, value: TabPaneType.DOUBLE_V2 },
          ]"
        />
      </div>
    </div>
    <!-- 音 -->
    <div v-show="selectedTab === 'sounds'" class="scroll settings">
      <!-- 駒音の大きさ -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.pieceSoundVolume }}</div>
        <input v-model.number="update.pieceVolume" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 時計音の大きさ -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.clockSoundVolume }}</div>
        <input v-model.number="update.clockVolume" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 時計音の高さ -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.clockSoundPitch }}</div>
        <input v-model.number="update.clockPitch" type="number" max="880" min="220" />
        <div class="form-item-small-label">Hz ({{ t.between(220, 880) }})</div>
      </div>
      <!-- 時計音の対象 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.clockSoundTarget }}
        </div>
        <HorizontalSelector
          v-model:value="update.clockSoundTarget"
          class="selector"
          :items="[
            { label: t.anyTurn, value: ClockSoundTarget.ALL },
            { label: t.onlyHumanTurn, value: ClockSoundTarget.ONLY_USER },
          ]"
        />
      </div>
    </div>
    <!-- 操作 -->
    <div v-show="selectedTab === 'controls'" class="scroll settings">
      <!-- ドラッグ＆ドロップ -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.enableDragAndDrop }}</div>
        <ToggleButton v-model:value="update.enableDragAndDrop" />
      </div>
      <!-- 移動可能なマスの表示 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.highlightMovableSquares }}</div>
        <ToggleButton v-model:value="update.highlightMovableSquares" />
      </div>
      <!-- 成・不成の表示 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.promotionSelector }}
        </div>
        <HorizontalSelector
          v-model:value="update.promotionSelectorStyle"
          class="selector"
          :items="[
            {
              label: t.centeredHorizontal,
              value: PromotionSelectorStyle.HORIZONTAL,
            },
            {
              label: t.promoteFirstVertical,
              value: PromotionSelectorStyle.VERTICAL_PREFER_BOTTOM,
            },
            {
              label: t.promoteFirstHorizontal,
              value: PromotionSelectorStyle.HORIZONTAL_PREFER_RIGHT,
            },
          ]"
        />
      </div>
      <!-- 棋譜 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.record }}</div>
        <HorizontalSelector
          v-model:value="update.recordShortcutKeys"
          class="selector"
          :items="[
            { label: t.useUpDownToMove1Ply, value: RecordShortcutKeys.VERTICAL },
            { label: t.useLeftRightToMove1Ply, value: RecordShortcutKeys.HORIZONTAL },
          ]"
        />
      </div>
    </div>
    <!-- 棋譜 -->
    <div v-show="selectedTab === 'record'" class="scroll settings">
      <!-- デフォルトの保存形式 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">
          {{ t.defaultRecordFileFormat }}
        </div>
        <HorizontalSelector
          v-model:value="update.defaultRecordFileFormat"
          class="selector"
          :items="[
            { label: '.kif', value: RecordFileFormat.KIF },
            { label: '.kifu', value: RecordFileFormat.KIFU },
            { label: '.ki2', value: RecordFileFormat.KI2 },
            { label: '.ki2u', value: RecordFileFormat.KI2U },
            { label: '.csa', value: RecordFileFormat.CSA },
            { label: '.jkf', value: RecordFileFormat.JKF },
          ]"
        />
      </div>
      <!-- 文字コード -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.textEncoding }}
        </div>
        <HorizontalSelector
          v-model:value="update.textDecodingRule"
          class="selector"
          :items="[
            { label: t.strict, value: TextDecodingRule.STRICT },
            { label: t.autoDetect, value: TextDecodingRule.AUTO_DETECT },
          ]"
        />
      </div>
      <!-- 常に UTF-8 で出力 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.alwaysOutputUTF8 }}</div>
        <ToggleButton v-model:value="update.useUTF8ForKifAndKi2" />
      </div>
      <div v-if="update.useUTF8ForKifAndKi2" class="form-group warning">
        <div class="note">{{ t.someOldShogiAppsCannotReadUTF8KifFiles }}</div>
      </div>
      <div
        v-if="update.useUTF8ForKifAndKi2 && update.textDecodingRule === TextDecodingRule.STRICT"
        class="form-group danger"
      >
        <div class="note">{{ t.strictDecodingMayFailToReadUTF8KifFiles }}</div>
      </div>
      <!-- 改行文字 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.newlineCharacter }}
        </div>
        <HorizontalSelector
          v-model:value="update.returnCode"
          class="selector"
          :items="[
            { label: 'CRLF (Windows)', value: '\r\n' },
            { label: 'LF (UNIX/Mac)', value: '\n' },
            { label: `CR (${t.old90sMac})`, value: '\r' },
          ]"
        />
      </div>
      <!-- 棋譜ファイル名-->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.recordFileName }}
        </div>
        <input v-model="update.recordFileNameTemplate" class="file-path" type="text" />
        <button class="thin auxiliary" @click="howToWriteFileNameTemplate">
          <Icon :icon="IconType.HELP" />
        </button>
      </div>
      <!-- CSA V3 で出力 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.csaV3Output }}</div>
        <ToggleButton v-model:value="update.useCSAV3" />
      </div>
      <!-- USI の局面表記 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.positionOfUSIOutput }}</div>
        <HorizontalSelector
          v-once
          class="selector"
          :value="String(update.enableUSIFileStartpos)"
          :items="[
            { label: t.onlySFEN, value: 'false' },
            { label: 'startpos / SFEN', value: 'true' },
          ]"
          @update:value="
            (value: string) => {
              update.enableUSIFileStartpos = value === 'true';
            }
          "
        />
      </div>
      <!-- USI の指し手表記 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.movesOfUSIOutput }}</div>
        <HorizontalSelector
          class="selector"
          :value="String(update.enableUSIFileSpecialMoves)"
          :items="[
            { label: t.minimal, value: 'false' },
            { label: t.all, value: 'true' },
          ]"
          @update:value="
            (value: string) => {
              update.enableUSIFileSpecialMoves = value === 'true';
            }
          "
        />
      </div>
      <!-- 貼り付けダイアログを表示 -->
      <div v-if="isNative()" class="form-item">
        <div class="form-item-label-wide">{{ t.pasteDialog }}</div>
        <ToggleButton v-model:value="update.showPasteDialog" />
      </div>
      <!-- 同一局面を常に検出 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.liveDuplicatePositionDetection }}</div>
        <ToggleButton v-model:value="update.liveDuplicatePositionDetection" />
      </div>
      <!-- 分岐の表示 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.branchListMode }}</div>
        <HorizontalSelector
          v-model:value="update.branchListMode"
          class="selector"
          :items="[
            { label: t.previousMoveBranches, value: BranchListMode.SIBLING },
            { label: t.nextMoveBranches, value: BranchListMode.NEXT_MOVE },
          ]"
        />
      </div>
    </div>
    <!-- 定跡 -->
    <div v-if="!isMobileWebApp()" v-show="selectedTab === 'book'" class="scroll settings">
      <!-- On-the-fly 閾値 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.onTheFlyThreshold }}</div>
        <table class="subgroup">
          <tbody>
            <tr>
              <td>Yane2016</td>
              <td>
                <input
                  v-model.number="update.yaneBookOnTheFlyThresholdMB"
                  type="number"
                  max="512"
                  min="0"
                />
                <div class="form-item-small-label">MB ({{ t.between(0, 512) }})</div>
              </td>
            </tr>
            <tr>
              <td>YBB</td>
              <td>
                <input
                  v-model.number="update.ybbOnTheFlyThresholdMB"
                  type="number"
                  :disabled="update.bookBackend === 'wasm'"
                  max="512"
                  min="0"
                />
                <div class="form-item-small-label">MB ({{ t.between(0, 512) }})</div>
              </td>
            </tr>
            <tr>
              <td>Apery</td>
              <td>
                <input
                  v-model.number="update.aperyBookOnTheFlyThresholdMB"
                  type="number"
                  :disabled="update.bookBackend === 'wasm'"
                  max="512"
                  min="0"
                />
                <div class="form-item-small-label">MB ({{ t.between(0, 512) }})</div>
              </td>
            </tr>
            <tr>
              <td>SBK</td>
              <td>
                <input
                  v-model.number="update.sbkOnTheFlyThresholdMB"
                  type="number"
                  :disabled="update.bookBackend === 'wasm'"
                  max="128"
                  min="0"
                />
                <div class="form-item-small-label">MB ({{ t.between(0, 128) }})</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <!-- 定跡の処理方式 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.bookBackend }}</div>
        <HorizontalSelector
          v-model:value="update.bookBackend"
          class="selector"
          :items="[
            { label: t.bookBackendNew, value: 'wasm' },
            { label: t.bookBackendLegacy, value: 'js' },
          ]"
        />
      </div>
    </div>
    <!-- USI プロトコル -->
    <div v-show="selectedTab === 'usi'" class="scroll settings">
      <!-- オプション名を翻訳 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">
          {{ t.translateOptionName }}
        </div>
        <ToggleButton v-model:value="update.translateEngineOptionName" />
        <div class="form-item-small-label">({{ t.functionalOnJapaneseOnly }})</div>
      </div>
      <!-- 最大起動待ち時間 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.maxStartupTime }}
        </div>
        <input v-model.number="update.engineTimeoutSeconds" type="number" max="300" min="1" />
        <div class="form-item-small-label">{{ t.secondsSuffix }} ({{ t.between(1, 300) }})</div>
      </div>
      <!-- ノード数表記 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.nodeCountFormat }}</div>
        <HorizontalSelector
          v-model:value="update.nodeCountFormat"
          class="selector"
          :items="[
            { label: t.plainNumber, value: NodeCountFormat.PLAIN },
            { label: t.commaSeparated, value: NodeCountFormat.COMMA_SEPARATED },
            { label: t.compact, value: NodeCountFormat.COMPACT },
            { label: '日本語', value: NodeCountFormat.JAPANESE },
          ]"
        />
      </div>
    </div>
    <!-- 評価値・期待勝率・読み筋 -->
    <div v-show="selectedTab === 'evaluation'" class="scroll settings">
      <!-- 評価値の符号 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.signOfEvaluation }}
        </div>
        <HorizontalSelector
          v-model:value="update.evaluationViewFrom"
          class="selector"
          :items="[
            { label: t.swapEachTurnChange, value: EvaluationViewFrom.EACH },
            {
              label: t.alwaysSenteIsPositive,
              value: EvaluationViewFrom.BLACK,
            },
          ]"
        />
      </div>
      <!-- 矢印の表示本数 -->
      <div class="form-item">
        <div class="form-item-label-wide">
          {{ t.maxArrows }}
        </div>
        <input v-model.number="update.maxArrowsPerEngine" type="number" max="10" min="0" />
        <div class="form-item-small-label">({{ t.between(0, 10) }})</div>
      </div>
      <!-- 矢印の評価値範囲 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.arrowScoreDiffRange }}</div>
        <input v-model.number="update.arrowScoreDiffRange" type="number" min="0" />
      </div>
      <!-- 矢印に評価値を表示 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.showArrowScore }}</div>
        <ToggleButton v-model:value="update.showArrowScore" />
      </div>
      <!-- 勝率換算係数 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">
          {{ t.winRateCoefficient }}
        </div>
        <input v-model.number="update.coefficientInSigmoid" type="number" max="10000" min="1" />
        <div class="form-item-small-label">({{ t.recommended }}: {{ t.between(600, 1500) }})</div>
      </div>
      <!-- 緩手の閾値 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.inaccuracyThreshold }}</div>
        <input v-model.number="update.badMoveLevelThreshold1" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 疑問手の閾値 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.dubiousThreshold }}</div>
        <input v-model.number="update.badMoveLevelThreshold2" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 悪手の閾値 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.mistakeThreshold }}</div>
        <input v-model.number="update.badMoveLevelThreshold3" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- 大悪手の閾値 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.blunderThreshold }}</div>
        <input v-model.number="update.badMoveLevelThreshold4" type="number" max="100" min="0" />
        <div class="form-item-small-label">%</div>
      </div>
      <!-- PV表示手数 -->
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.maxPVLength }}</div>
        <input v-model.number="update.maxPVTextLength" type="number" max="100" min="5" />
        <div class="form-item-small-label">({{ t.between(5, 100) }})</div>
        <button class="thin auxiliary" @click="whatIsMaxPVLengthSetting">
          <Icon :icon="IconType.HELP" />
        </button>
      </div>
      <!-- コメントの形式 -->
      <div v-if="!isMobileWebApp()" class="form-item">
        <div class="form-item-label-wide">{{ t.commentFormat }}</div>
        <HorizontalSelector
          v-model:value="update.searchCommentFormat"
          class="selector"
          :items="[
            { label: t.shogiHome, value: SearchCommentFormat.SHOGIHOME },
            { label: 'Floodgate', value: SearchCommentFormat.FLOODGATE },
            { label: 'CSA V3', value: SearchCommentFormat.CSA3 },
            { label: 'ShogiGUI', value: SearchCommentFormat.SHOGIGUI },
          ]"
        />
      </div>
    </div>
    <!-- アプリバージョン -->
    <div v-if="!isMobileWebApp()" v-show="selectedTab === 'version'" class="scroll settings">
      <div class="form-item">
        <div class="form-item-label-wide">{{ t.installed }}</div>
        {{ appInfo.appVersion }} ({{ appInfo.buildVersion }})
      </div>
      <!-- Store 版の更新は Microsoft Store が行うため、インストール済みのバージョンのみ表示する。 -->
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.latest }}</div>
        {{ versionStatus.knownReleases?.latest.version ?? t.unknown }}
      </div>
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.stable }}</div>
        {{ versionStatus.knownReleases?.stable.version ?? t.unknown }}
      </div>
      <div v-if="isNative() && !isWindowsStore()" class="form-item">
        <button class="thin" @click="checkForUpdates">{{ t.checkForUpdates }}</button>
      </div>
    </div>
    <!-- 開発者向け -->
    <div v-if="!isMobileWebApp()" v-show="selectedTab === 'developer'" class="scroll settings">
      <!-- Store 版ではログの出力先 (AppData) をユーザーが参照できないため、ログの設定を表示しない。 -->
      <div v-if="!isWindowsStore()" class="form-group warning">
        <div v-if="!isNative()" class="note">
          {{ t.inBrowserLogsOutputToConsoleAndIgnoreThisSetting }}
        </div>
        <div v-if="isNative()" class="note">
          {{ t.shouldRestartToApplyLogSettings }}
        </div>
        <div v-if="isNative()" class="note">
          {{ t.canOpenLogDirectoryFromMenu }}
        </div>
        <div v-if="isNative()" class="note">
          {{ t.hasNoOldLogCleanUpFeature }}
        </div>
      </div>
      <!-- アプリログを出力 -->
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.enableAppLog }}</div>
        <ToggleButton v-model:value="update.enableAppLog" />
      </div>
      <!-- USI通信ログを出力 -->
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.enableUSILog }}</div>
        <ToggleButton v-model:value="update.enableUSILog" />
      </div>
      <!-- CSA通信ログを出力 -->
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.enableCSALog }}</div>
        <ToggleButton v-model:value="update.enableCSALog" />
      </div>
      <!-- ログレベル -->
      <div v-if="!isWindowsStore()" class="form-item">
        <div class="form-item-label-wide">{{ t.logLevel }}</div>
        <HorizontalSelector
          v-model:value="update.logLevel"
          class="selector"
          :items="[
            { label: 'DEBUG', value: LogLevel.DEBUG },
            { label: 'INFO', value: LogLevel.INFO },
            { label: 'WARN', value: LogLevel.WARN },
            { label: 'ERROR', value: LogLevel.ERROR },
          ]"
        />
      </div>
      <div v-if="isNative()" class="form-group warning">
        <div class="note">
          {{ t.shouldRestartToApplyLowLevelSettings }}
        </div>
      </div>
      <!-- ハードウェアアクセラレーション無効化 -->
      <div v-if="isNative()" class="form-item">
        <div class="form-item-label-wide">Enable HWA</div>
        <ToggleButton v-model:value="update.enableHardwareAcceleration" />
        <button class="thin auxiliary" @click="aboutDisableHWASetting">
          <Icon :icon="IconType.HELP" />
        </button>
      </div>
    </div>
    <!-- ライセンス -->
    <div v-if="!isNative()" v-show="selectedTab === 'license'" class="scroll settings">
      <button @click="openCopyright">Confirm copyright and license</button>
    </div>
    <div class="main-buttons">
      <button data-hotkey="Enter" autofocus @click="saveAndClose()">
        {{ t.saveAndClose }}
      </button>
      <button data-hotkey="Escape" @click="cancel()">
        {{ t.cancel }}
      </button>
    </div>
  </DialogFrame>
</template>

<script setup lang="ts">
import { t, Language } from "@/common/i18n";
import { en } from "@/common/i18n/locales/en";
import {
  PieceImageType,
  BoardImageType,
  PieceStandImageType,
  BoardLabelType,
  BranchListMode,
  HandPieceOrder,
  LeftSideControlType,
  PromotionSelectorStyle,
  RightSideControlType,
  TabPaneType,
  EvaluationViewFrom,
  Thema,
  BackgroundImageType,
  TextDecodingRule,
  ClockSoundTarget,
  AppSettingsUpdate,
  NodeCountFormat,
  RecordShortcutKeys,
} from "@/common/settings/app";
import ImageSelector from "@/renderer/view/dialog/ImageSelector.vue";
import { CustomImageType } from "@/common/settings/image";
import ToggleButton from "@/renderer/view/primitive/ToggleButton.vue";
import { useStore } from "@/renderer/store";
import { ref, computed, onMounted, onBeforeUnmount, watch } from "vue";
import api, { appInfo, isMobileWebApp, isNative, isWindowsStore } from "@/renderer/ipc/api";
import { useAppSettings } from "@/renderer/store/settings";
import { LogLevel } from "@/common/log";
import HorizontalSelector from "@/renderer/view/primitive/HorizontalSelector.vue";
import { RecordFileFormat } from "@/common/file/record";
import { IconType } from "@/renderer/assets/icons";
import Icon from "@/renderer/view/primitive/Icon.vue";
import { VersionStatus } from "@/common/version";
import {
  disableHWASettingWikiPageURL,
  fileNameTemplateWikiPageURL,
  maxPVLengthSettingWikiPageURL,
} from "@/common/links/github";
import { useErrorStore } from "@/renderer/store/error";
import { useBusyState } from "@/renderer/store/busy";
import { BoardLayoutType } from "@/common/settings/layout";
import { SearchCommentFormat } from "@/common/settings/comment";
import DialogFrame from "./DialogFrame.vue";
import { openCopyright } from "@/renderer/helpers/copyright.js";

const store = useStore();
const selectedTab = ref("view");
const tabItems = computed(() => [
  { label: t.view, value: "view" },
  { label: t.sounds, value: "sounds" },
  { label: t.controls, value: "controls" },
  { label: t.record, value: "record" },
  ...(!isMobileWebApp() ? [{ label: t.book, value: "book" }] : []),
  { label: t.usiProtocol, value: "usi" },
  { label: t.evaluationAndEstimatedWinRateAndPV, value: "evaluation" },
  ...(!isMobileWebApp()
    ? [
        { label: t.appVersion, value: "version" },
        { label: t.forDevelopers, value: "developer" },
      ]
    : []),
  ...(!isNative() ? [{ label: t.license, value: "license" }] : []),
]);
const busyState = useBusyState();
const org = useAppSettings();
const update = ref({
  // この画面で扱う要素だけをコピー
  language: org.language,
  thema: org.thema,
  backgroundImageType: org.backgroundImageType,
  backgroundImageFileURL: org.backgroundImageFileURL,
  boardLayoutType: org.boardLayoutType,
  pieceImage: org.pieceImage,
  pieceImageFileURL: org.pieceImageFileURL,
  deletePieceImageMargin: org.deletePieceImageMargin,
  boardImage: org.boardImage,
  boardImageFileURL: org.boardImageFileURL,
  boardColor: org.boardColor,
  boardGridColor: org.boardGridColor,
  pieceStandImage: org.pieceStandImage,
  pieceStandImageFileURL: org.pieceStandImageFileURL,
  pieceStandColor: org.pieceStandColor,
  handPieceOrder: org.handPieceOrder,
  enableTransparent: org.enableTransparent,
  boardOpacity: Math.round(org.boardOpacity * 100),
  pieceStandOpacity: Math.round(org.pieceStandOpacity * 100),
  recordOpacity: Math.round(org.recordOpacity * 100),
  promotionSelectorStyle: org.promotionSelectorStyle,
  enableDragAndDrop: org.enableDragAndDrop,
  highlightMovableSquares: org.highlightMovableSquares,
  boardLabelType: org.boardLabelType,
  leftSideControlType: org.leftSideControlType,
  rightSideControlType: org.rightSideControlType,
  tabPaneType: org.tabPaneType,
  branchListMode: org.branchListMode,
  pieceVolume: org.pieceVolume,
  clockVolume: org.clockVolume,
  clockPitch: org.clockPitch,
  clockSoundTarget: org.clockSoundTarget,
  recordShortcutKeys: org.recordShortcutKeys,
  defaultRecordFileFormat: org.defaultRecordFileFormat,
  textDecodingRule: org.textDecodingRule,
  returnCode: org.returnCode,
  recordFileNameTemplate: org.recordFileNameTemplate,
  useCSAV3: org.useCSAV3,
  useUTF8ForKifAndKi2: org.useUTF8ForKifAndKi2,
  enableUSIFileStartpos: org.enableUSIFileStartpos,
  enableUSIFileSpecialMoves: org.enableUSIFileSpecialMoves,
  showPasteDialog: org.showPasteDialog,
  liveDuplicatePositionDetection: org.liveDuplicatePositionDetection,
  yaneBookOnTheFlyThresholdMB: org.yaneBookOnTheFlyThresholdMB,
  aperyBookOnTheFlyThresholdMB: org.aperyBookOnTheFlyThresholdMB,
  sbkOnTheFlyThresholdMB: org.sbkOnTheFlyThresholdMB,
  ybbOnTheFlyThresholdMB: org.ybbOnTheFlyThresholdMB,
  bookBackend: org.bookBackend,
  translateEngineOptionName: org.translateEngineOptionName,
  engineTimeoutSeconds: org.engineTimeoutSeconds,
  nodeCountFormat: org.nodeCountFormat,
  evaluationViewFrom: org.evaluationViewFrom,
  maxArrowsPerEngine: org.maxArrowsPerEngine,
  arrowScoreDiffRange: org.arrowScoreDiffRange,
  showArrowScore: org.showArrowScore,
  coefficientInSigmoid: org.coefficientInSigmoid,
  badMoveLevelThreshold1: org.badMoveLevelThreshold1,
  badMoveLevelThreshold2: org.badMoveLevelThreshold2,
  badMoveLevelThreshold3: org.badMoveLevelThreshold3,
  badMoveLevelThreshold4: org.badMoveLevelThreshold4,
  maxPVTextLength: org.maxPVTextLength,
  searchCommentFormat: org.searchCommentFormat,
  enableAppLog: org.enableAppLog,
  enableUSILog: org.enableUSILog,
  enableCSALog: org.enableCSALog,
  logLevel: org.logLevel,
  enableHardwareAcceleration: org.enableHardwareAcceleration,
});
const versionStatus = ref({} as VersionStatus);

function reverseFormat(source: AppSettingsUpdate): AppSettingsUpdate {
  return {
    ...source,
    boardOpacity: Math.max(0, Math.min(100, source.boardOpacity! / 100)),
    pieceStandOpacity: Math.max(0, Math.min(100, source.pieceStandOpacity! / 100)),
    recordOpacity: Math.max(0, Math.min(100, source.recordOpacity! / 100)),
    pieceVolume: Math.max(0, Math.min(100, source.pieceVolume!)),
    clockVolume: Math.max(0, Math.min(100, source.clockVolume!)),
    clockPitch: Math.max(220, Math.min(880, source.clockPitch!)),
  };
}

onMounted(() => {
  api.getVersionStatus().then((status) => {
    versionStatus.value = status;
  });
  watch(
    update,
    (value) => {
      const ret = useAppSettings().setTemporaryUpdate(reverseFormat(value));
      if (ret instanceof Promise) {
        busyState.retain();
        ret.finally(() => {
          busyState.release();
        });
      }
    },
    { deep: true },
  );
});

onBeforeUnmount(() => {
  useAppSettings().clearTemporaryUpdate();
});

const saveAndClose = async () => {
  busyState.retain();
  try {
    await useAppSettings().updateAppSettings(reverseFormat(update.value));
    store.closeAppSettingsDialog();
  } catch (e) {
    useErrorStore().add(e);
  } finally {
    busyState.release();
  }
};

const checkForUpdates = async () => {
  busyState.retain();
  try {
    await api.checkUpdates();
    versionStatus.value = await api.getVersionStatus();
  } catch (e) {
    useErrorStore().add(e);
  } finally {
    busyState.release();
  }
};

const howToWriteFileNameTemplate = () => {
  api.openWebBrowser(fileNameTemplateWikiPageURL);
};

const whatIsMaxPVLengthSetting = () => {
  api.openWebBrowser(maxPVLengthSettingWikiPageURL);
};

const aboutDisableHWASetting = () => {
  api.openWebBrowser(disableHWASettingWikiPageURL);
};

const cancel = () => {
  store.closeAppSettingsDialog();
};
</script>

<style scoped>
.tab-selector {
  max-width: 590px;
}
.settings {
  border: 1px solid var(--dialog-border-color);
  padding: 10px;
  margin: 10px 0px 10px 0px;
  max-width: 590px;
  height: 800px;
  margin-top: 0;
}
.subgroup {
  display: inline-table;
  border: 0;
}
.subgroup td:not(:first-child) {
  padding-left: 10px;
}
input.file-path {
  width: min(250px, 60vw);
}
.image-selector {
  display: inline-block;
  width: 200px;
}
.color-selector {
  display: inline-block;
  height: 24px;
  margin-left: 5px;
}
.selector {
  max-width: 400px;
}
button.auxiliary {
  margin-left: 5px;
  padding-left: 8px;
  padding-right: 8px;
}
</style>
