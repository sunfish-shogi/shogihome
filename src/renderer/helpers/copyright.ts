import { t } from "@/common/i18n/index.js";
import { licenseURL } from "@/common/links/github.js";
import { Link } from "@/common/message.js";
import { isNative } from "@/renderer/ipc/api.js";
import { loadBuiltinEngineLicenses } from "@/renderer/wasm-engine/catalog.js";
import { useStore } from "@/renderer/store/index.js";
import { buildProfile } from "virtual:shogihome/build-profile";

// 配布物 (結合物) 自身のライセンス。
//
// 本家の配布物は MIT で、t.shogiHome のリンクがそれにあたる。特別版では
// 組み込んだエンジンのライセンス次第で結合物全体の条件が変わるため
// (GPL のエンジンを組み込めば結合物も GPL になる)、ビルドプロファイルで足せるようにしてある。
function distributionLinks(): Link[] {
  const distribution = buildProfile.license.distribution;
  if (!distribution) {
    return [];
  }
  const links: Link[] = [
    {
      type: "link",
      text: distribution.text,
      url: distribution.url,
    },
  ];
  if (distribution.sourceURL) {
    links.push({
      type: "link",
      text: `${distribution.text} Source Code`,
      url: distribution.sourceURL,
    });
  }
  return links;
}

// 組み込み WebAssembly エンジンのライセンス。
//
// エンジンを配布物に含むのは Web 版だけで (Electron 版は .electron-builder.config.mjs の
// files に engines/ を含めない)、ライセンスの内容はエンジンのマニフェストが持つ。
// そのためここでの取得は非同期になる。読み込めなかったエンジンは catalog.ts 側で
// 除外されるため、ライセンス表示そのものは妨げない。
async function builtinEngineLinks(): Promise<Link[]> {
  if (isNative()) {
    return [];
  }
  const links: Link[] = [];
  for (const license of await loadBuiltinEngineLicenses()) {
    links.push({
      type: "link",
      text: `${license.subject} (${license.spdx})`,
      url: license.url,
    });
    if (license.source) {
      links.push({
        type: "link",
        text: `${license.subject} Source Code`,
        url: license.source,
      });
    }
  }
  return links;
}

// ShogiHome 本体・配布物・組み込みエンジンのライセンスへのリンク。
// サードパーティのライブラリの一覧は loadThirdPartyLicenses で読む。
export async function loadLicenseLinks(): Promise<Link[]> {
  return [
    {
      type: "link",
      text: t.shogiHome,
      url: licenseURL,
    },
    ...distributionLinks(),
    ...(await builtinEngineLinks()),
  ];
}

// サードパーティのライセンス一覧の 1 項目。
// ビルド時に plugins/third_party_licenses.ts が出力する third-party-licenses.json の形。
export type ThirdPartyLicense = {
  name: string;
  version?: string;
  license: string;
  publisher?: string;
  repository?: string;
  text?: string;
};

const THIRD_PARTY_LICENSES_URL = "./third-party-licenses.json";

// アプリに同梱されたサードパーティのライセンス一覧を読む。
// 一覧はビルドごとに作られるため、常にこのアプリ自身に含まれるものと一致する。
export async function loadThirdPartyLicenses(): Promise<ThirdPartyLicense[]> {
  const response = await fetch(THIRD_PARTY_LICENSES_URL);
  if (!response.ok) {
    throw new Error(
      `failed to load ${THIRD_PARTY_LICENSES_URL}: ${response.status} ${response.statusText}`,
    );
  }
  const json = await response.json();
  if (!json || !Array.isArray(json.packages)) {
    throw new Error(`invalid ${THIRD_PARTY_LICENSES_URL}`);
  }
  return json.packages as ThirdPartyLicense[];
}

// ライセンス表示を開く。
export function openCopyright(): void {
  useStore().showLicenseDialog();
}
