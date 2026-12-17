<template>
  <DialogFrame limited @cancel="onClose">
    <div class="title">Copyright and License</div>
    <div class="form-group entries scroll">
      <!-- ShogiHome やエンジンのライセンスはリンクとして、アコーディオンの見出しと揃えて並べる。 -->
      <div v-for="(link, index) of links" :key="`link-${index}`" class="entry">
        <span class="marker"></span>
        <a class="link" @click="api.openWebBrowser(link.url)">{{ link.text }}</a>
      </div>
      <div v-if="packages === null" class="entry">
        <span class="marker"></span>
        <span>Loading...</span>
      </div>
      <details v-for="(pkg, index) of packages" :key="`package-${index}`" class="entry package">
        <summary><span class="marker"></span>{{ packageLabel(pkg) }}</summary>
        <div class="package-body">
          <div v-if="pkg.publisher" class="package-info">{{ pkg.publisher }}</div>
          <div v-if="pkg.repository" class="package-info">
            <a class="link" @click="api.openWebBrowser(pkg.repository)">
              {{ pkg.repository }}
            </a>
          </div>
          <pre v-if="pkg.text" class="license-text">{{ pkg.text }}</pre>
        </div>
      </details>
    </div>
    <div class="main-buttons">
      <button autofocus data-hotkey="Escape" @click="onClose">{{ t.close }}</button>
    </div>
  </DialogFrame>
</template>

<script setup lang="ts">
import { t } from "@/common/i18n";
import { Link } from "@/common/message";
import api from "@/renderer/ipc/api";
import {
  loadLicenseLinks,
  loadThirdPartyLicenses,
  ThirdPartyLicense,
} from "@/renderer/helpers/copyright";
import { useStore } from "@/renderer/store";
import { useErrorStore } from "@/renderer/store/error";
import { onMounted, ref } from "vue";
import DialogFrame from "./DialogFrame.vue";

const store = useStore();
const links = ref<Link[]>([]);
const packages = ref<ThirdPartyLicense[] | null>(null);

onMounted(() => {
  loadLicenseLinks()
    .then((result) => (links.value = result))
    .catch((e) => useErrorStore().add(e));
  loadThirdPartyLicenses()
    .then((result) => (packages.value = result))
    .catch((e) => {
      packages.value = [];
      useErrorStore().add(e);
    });
});

const packageLabel = (pkg: ThirdPartyLicense) =>
  [pkg.name, pkg.version, `(${pkg.license})`].filter(Boolean).join(" ");

const onClose = () => {
  store.closeLicenseDialog();
};
</script>

<style scoped>
.entries {
  width: min(640px, calc(100vw - 80px));
  height: calc(100vh - 220px);
  max-height: 560px;
  text-align: left;
}
.entry {
  margin: 2px 0;
}
/* リンクとアコーディオンの見出しの文字の位置を揃えるため、どちらも同じ幅の印の欄を持つ。 */
.marker {
  display: inline-block;
  width: 1.2em;
}
.package > summary {
  display: block;
  list-style: none;
  cursor: pointer;
  user-select: text;
}
.package > summary::-webkit-details-marker {
  display: none;
}
.package > summary > .marker::before {
  content: "\25B6";
  font-size: 0.8em;
}
.package[open] > summary > .marker::before {
  content: "\25BC";
}
.package-body {
  margin-left: 1.2em;
}
.package-info {
  font-size: 0.9em;
}
.link {
  cursor: pointer;
  text-decoration: underline;
}
.license-text {
  font-size: 0.8em;
  white-space: pre-wrap;
  user-select: text;
}
</style>
