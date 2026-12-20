/* eslint-disable no-console */
import { ZipArchive } from "archiver";
import fs from "node:fs";

const platform = process.argv[2];
const version = process.argv[3];
const variant = process.argv[4] || "installer";

const packageJson = JSON.parse(fs.readFileSync("./package.json"));
if (`v${packageJson.version}` !== version) {
  throw new Error("invalid release version");
}

/**
 * @param {string} outputPath 出力する zip のパス
 * @param {string | { directory: string, name: string }} source
 *   dist 直下から集めるファイルの glob パターン、またはディレクトリ (zip の中では name に置く)
 */
function createArchive(outputPath, source) {
  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath).on("error", reject).on("finish", resolve);
    const archive = new ZipArchive()
      .on("warning", function (err) {
        if (err.code === "ENOENT") {
          console.log(err);
        } else {
          reject(err);
        }
      })
      .on("error", reject);
    archive.pipe(output);
    if (typeof source === "string") {
      archive.glob(source, { cwd: "dist" });
    } else {
      archive.directory(source.directory, source.name);
    }
    // サードパーティのライセンスはインストーラー (アプリ) の中に含まれ、アプリから開ける。
    archive.file("LICENSE", { name: "LICENSE.txt" });
    archive.finalize().catch(reject);
  });
}

switch (platform) {
  case "win":
    switch (variant) {
      case "portable":
        await createArchive(`dist/release-${version}-win-portable.zip`, "*.exe");
        break;
      case "archive":
        // インストールせずに使うアーカイブ版。展開したアプリ一式を ShogiHome ディレクトリに入れる。
        await createArchive(`dist/release-${version}-win-archive.zip`, {
          directory: "dist/win-unpacked",
          name: "ShogiHome",
        });
        break;
      case "appx":
        await createArchive(`dist/release-${version}-appx.zip`, "*.appx");
        break;
      default:
        await createArchive(`dist/release-${version}-win.zip`, "*.exe");
        break;
    }
    break;
  case "mac":
    await createArchive(`dist/release-${version}-mac.zip`, "*.dmg");
    break;
  case "linux":
    await Promise.all([
      createArchive(`dist/release-${version}-linux-appimage.zip`, "*.AppImage"),
      createArchive(`dist/release-${version}-linux-deb.zip`, "*.deb"),
    ]);
    break;
  default:
    throw new Error("unknown platform");
}
