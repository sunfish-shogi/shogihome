// 前例の棋譜を開く (specs/record-index.md の「前例を開く」)。
// 局面を確かめてから、棋譜ファイルと手数を引数にして ShogiHome を新しく起動する。

import fs from "node:fs";
import { t } from "@/common/i18n/index.js";
import {
  detectRecordFileFormatByPath,
  importRecordFromBuffer,
  RecordFileFormat,
} from "@/common/file/record.js";
import { PrecedentLocation } from "@/common/record-index.js";
import { TextDecodingRule } from "@/common/settings/app.js";
import { loadAppSettings } from "@/background/settings.js";
import { launchNewInstance } from "@/background/proc/instance.js";
import { getAppLogger } from "@/background/log.js";

/** SFEN の手数の部分を除く */
function withoutPly(sfen: string): string {
  return sfen.split(" ").slice(0, 3).join(" ");
}

/**
 * 前例の棋譜を確かめる。インデクスが古い場合や、インデクスと tsshogi の解釈が違う場合は Error を返す。
 * (specs/record-index.md の「検索結果が古い場合の扱い」)
 */
export async function verifyPrecedent(location: PrecedentLocation): Promise<Error | undefined> {
  let data: Buffer;
  try {
    data = await fs.promises.readFile(location.path);
  } catch {
    return new Error(`${t.precedentFileNotFound}: ${location.path}`);
  }
  const appSettings = await loadAppSettings();
  const format = detectRecordFileFormatByPath(location.path) || RecordFileFormat.KIF;
  const record = importRecordFromBuffer(data, format, {
    autoDetect: appSettings.textDecodingRule === TextDecodingRule.AUTO_DETECT,
  });
  if (record instanceof Error) {
    return new Error(`${t.precedentPositionNotFound}: ${location.path}`);
  }
  record.goto(location.ply);
  if (withoutPly(record.position.sfen) !== withoutPly(location.sfen)) {
    return new Error(`${t.precedentPositionNotFound}: ${location.path}`);
  }
  return undefined;
}

/** 前例の棋譜を、該当する手数で新しい ShogiHome で開く。 */
export function openPrecedentInNewInstance(location: PrecedentLocation): void {
  getAppLogger().info("open precedent in a new instance: %s (ply=%d)", location.path, location.ply);
  launchNewInstance([location.path, "-n", String(location.ply)]);
}
