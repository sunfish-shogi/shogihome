import { spawn } from "node:child_process";
import { app } from "electron";

/**
 * ShogiHome を新しく起動する (別のプロセスとして起動し、終了を待たない)。
 * @param args コマンドライン引数 (例: 棋譜ファイルのパスと "-n <手数>")。src/background/proc/args.ts を参照。
 */
export function launchNewInstance(args: string[]): void {
  if (process.platform === "darwin" && app.isPackaged) {
    // macOS ではアプリケーションのバンドルを open -n で起動する
    const appPath = app.getPath("exe").replace("/Contents/MacOS/ShogiHome", "");
    const child = spawn("open", ["-n", appPath, "--args", ...args], {
      detached: true,
      stdio: "ignore",
    });
    child.unref();
    return;
  }
  // ポータブル版と AppImage は展開先の一時ディレクトリで動いているため、元の実行ファイルを起動する
  const exe = process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE || process.execPath;
  // 開発時 (electron .) はアプリのディレクトリを渡す
  const appArgs = app.isPackaged ? [] : [app.getAppPath()];
  const child = spawn(exe, [...appArgs, ...args], { detached: true, stdio: "ignore" });
  child.unref();
}
