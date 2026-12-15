<template>
  <DialogFrame limited @cancel="onClose">
    <div class="title">Copyright and License</div>
    <div class="form-group links">
      <button v-for="(link, index) of links" :key="index" @click="api.openWebBrowser(link.url)">
        {{ link.text }}
      </button>
    </div>
    <div class="form-group third-party">
      <div class="section-title">Third Party Libraries</div>
      <div class="packages scroll">
        <div v-if="packages === null" class="note">Loading...</div>
        <details v-for="(pkg, index) of packages" :key="index" class="package">
          <summary>{{ packageLabel(pkg) }}</summary>
          <div v-if="pkg.publisher" class="package-info">{{ pkg.publisher }}</div>
          <div v-if="pkg.repository" class="package-info">
            <a class="repository" @click="api.openWebBrowser(pkg.repository)">
              {{ pkg.repository }}
            </a>
          </div>
          <pre v-if="pkg.text" class="license-text">{{ pkg.text }}</pre>
        </details>
      </div>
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
.links {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  width: min(640px, calc(100vw - 80px));
}
.third-party {
  width: min(640px, calc(100vw - 80px));
}
.section-title {
  text-align: left;
  font-weight: bold;
}
.packages {
  height: calc(100vh - 300px);
  max-height: 480px;
  margin-top: 5px;
  text-align: left;
}
.package {
  margin: 2px 0;
}
.package > summary {
  cursor: pointer;
  user-select: text;
}
.package-info {
  margin-left: 1em;
  font-size: 0.9em;
}
.repository {
  cursor: pointer;
  text-decoration: underline;
}
.license-text {
  margin-left: 1em;
  font-size: 0.8em;
  white-space: pre-wrap;
  user-select: text;
}
</style>
