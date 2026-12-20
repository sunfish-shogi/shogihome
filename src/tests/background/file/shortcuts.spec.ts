import fs from "node:fs";
import path from "node:path";
import { shell } from "electron";
import { createDesktopShortcut } from "@/background/file/shortcuts.js";
import { getAppPath } from "@/background/proc/path-electron.js";

vi.mock("electron", () => ({ shell: { writeShortcutLink: vi.fn(() => true) } }));

const mockShell = shell as unknown as { writeShortcutLink: ReturnType<typeof vi.fn> };
const originalPlatform = process.platform;

function setPlatform(platform: NodeJS.Platform) {
  Object.defineProperty(process, "platform", { value: platform });
}

describe("file/shortcuts", () => {
  afterEach(() => {
    setPlatform(originalPlatform);
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  describe("windows", () => {
    beforeEach(() => {
      setPlatform("win32");
      vi.stubEnv("PORTABLE_EXECUTABLE_FILE", undefined);
      vi.stubEnv("PORTABLE_EXECUTABLE_DIR", undefined);
      vi.stubEnv("APPIMAGE", undefined);
    });

    it("installer", async () => {
      await createDesktopShortcut("windows-installer", ["foo.kif"]);
      expect(mockShell.writeShortcutLink).toBeCalledTimes(1);
      const [shortcutPath, options] = mockShell.writeShortcutLink.mock.calls[0];
      expect(shortcutPath).toBe(path.join(getAppPath("desktop"), "windows-installer.lnk"));
      expect(options.target).toBe(process.execPath);
      expect(options.cwd).toBe(process.cwd());
      expect(options.args).toBe(`"foo.kif"`);
    });

    it("portable", async () => {
      // ポータブル版は一時ディレクトリに展開されて動くため、元の exe とそのディレクトリを指す
      vi.stubEnv("PORTABLE_EXECUTABLE_FILE", "D:\\ShogiHome\\ShogiHome.exe");
      vi.stubEnv("PORTABLE_EXECUTABLE_DIR", "D:\\ShogiHome");
      await createDesktopShortcut("windows-portable", ["foo.kif"]);
      expect(mockShell.writeShortcutLink).toBeCalledTimes(1);
      const [, options] = mockShell.writeShortcutLink.mock.calls[0];
      expect(options.target).toBe("D:\\ShogiHome\\ShogiHome.exe");
      expect(options.cwd).toBe("D:\\ShogiHome");
    });
  });

  describe("linux", () => {
    beforeEach(() => {
      setPlatform("linux");
      vi.stubEnv("PORTABLE_EXECUTABLE_FILE", undefined);
      vi.stubEnv("APPIMAGE", undefined);
    });

    it("deb", async () => {
      await createDesktopShortcut("linux-deb", ["foo.kif"]);
      const content = fs.readFileSync(
        path.join(getAppPath("desktop"), "linux-deb.desktop"),
        "utf-8",
      );
      expect(content).toContain(`Exec="${process.execPath}" "foo.kif"\n`);
    });

    it("appimage", async () => {
      vi.stubEnv("APPIMAGE", "/home/user/ShogiHome.AppImage");
      await createDesktopShortcut("linux-appimage", ["foo.kif"]);
      const content = fs.readFileSync(
        path.join(getAppPath("desktop"), "linux-appimage.desktop"),
        "utf-8",
      );
      expect(content).toContain(`Exec="/home/user/ShogiHome.AppImage" "foo.kif"\n`);
    });
  });
});
