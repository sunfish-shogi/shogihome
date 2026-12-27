// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChildProcess } from "@/background/usi/process.js";

const isWin = process.platform === "win32";

// 実際のプロセスを起動して、標準入出力の扱いを確認する。
describe("background/usi/process", () => {
  let dir: string;
  let engine: ChildProcess | undefined;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "shogihome-usi-process-"));
  });

  afterEach(async () => {
    const pid = engine?.pid;
    if (engine && pid) {
      engine.kill();
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow());
    }
    engine = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function launch(script: string) {
    const scriptPath = path.join(dir, "engine.cjs");
    fs.writeFileSync(scriptPath, script);
    const enginePath = path.join(dir, isWin ? "engine.cmd" : "engine.sh");
    fs.writeFileSync(
      enginePath,
      isWin
        ? `@"${process.execPath}" "${scriptPath}"\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}"\n`,
      { mode: 0o755 },
    );
    const onReceive = vi.fn();
    const onStderr = vi.fn();
    const onError = vi.fn();
    const onClose = vi.fn();
    engine = new ChildProcess(enginePath)
      .on("receive", onReceive)
      .on("stderr", onStderr)
      .on("error", onError)
      .on("close", onClose);
    return { engine, onReceive, onStderr, onError, onClose };
  }

  it("send/receive", async () => {
    const { engine, onReceive, onError, onClose } = launch(`
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        if (line === "quit") process.exit(0);
        console.log("echo " + line);
      });
    `);
    engine.send("usi");
    await vi.waitFor(() => expect(onReceive).toBeCalledWith("echo usi"), { timeout: 4000 });
    engine.send("quit");
    await vi.waitFor(() => expect(onClose).toBeCalledWith(0, null), { timeout: 4000 });
    expect(onError).not.toBeCalled();
  });

  // 標準エラー出力を読まないと、パイプのバッファーが埋まった時点でエンジンが停止する。
  it("large stderr", async () => {
    const { engine, onReceive, onStderr, onClose } = launch(`
      require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
        if (line === "quit") process.exit(0);
        const text = "x".repeat(1023) + "\\n";
        for (let i = 0; i < 1024; i++) require("node:fs").writeSync(2, text);
        require("node:fs").writeSync(2, "last line without newline");
        console.log("bestmove resign");
      });
    `);
    engine.send("go");
    await vi.waitFor(() => expect(onReceive).toBeCalledWith("bestmove resign"), { timeout: 4000 });
    // Windows の kill() では cmd.exe しか終了しないため、エンジン自身に終了させる。
    engine.send("quit");
    await vi.waitFor(() => expect(onClose).toBeCalledWith(0, null), { timeout: 4000 });
    // 行単位で通知され、終了の直前に出力したものも失われない。
    expect(onStderr).toBeCalledTimes(1025);
    expect(onStderr).nthCalledWith(1, "x".repeat(1023));
    expect(onStderr).lastCalledWith("last line without newline");
    expect(onReceive).toBeCalledTimes(1);
  });

  // 捕捉されない例外が発生した場合は Vitest がエラーとして報告する。
  it("send to closed stdin", async () => {
    const { engine, onReceive, onError, onClose } = launch(`
      require("node:fs").closeSync(0);
      console.log("closed");
      setTimeout(() => {
        console.log("alive");
        process.exit(3);
      }, 300);
    `);
    await vi.waitFor(() => expect(onReceive).toBeCalledWith("closed"), { timeout: 4000 });
    engine.send("usi");
    engine.send("isready");
    await vi.waitFor(() => expect(onClose).toBeCalledWith(3, null), { timeout: 4000 });
    engine.send("quit");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onReceive).toBeCalledWith("alive");
    expect(onError).not.toBeCalled();
  });
});
