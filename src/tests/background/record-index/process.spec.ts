// @vitest-environment node
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { utilityProcess } from "electron";
import { Mocked } from "vitest";
import * as log from "@/background/log.js";
import { getRecordIndexBaseDir, RecordIndexHost } from "@/background/record-index/process.js";
import {
  RecordIndexHostRequest,
  RecordIndexHostResponse,
} from "@/background/record-index/protocol.js";
import { RecordIndexRootState, RecordIndexStatus } from "@/common/record-index.js";
import { getNopLogger } from "@/tests/mock/log.js";

vi.mock("electron", () => ({ utilityProcess: { fork: vi.fn() }, app: {} }));
vi.mock("@/background/log.js");

const mockLog = log as Mocked<typeof log>;

class FakeUtilityProcess extends EventEmitter {
  stdout = null;
  stderr = null;
  postMessage = vi.fn();
  kill = vi.fn();

  requests(type: RecordIndexHostRequest["type"]) {
    return this.postMessage.mock.calls
      .map((args) => args[0] as RecordIndexHostRequest)
      .filter((request) => request.type === type);
  }

  respond(response: RecordIndexHostResponse) {
    this.emit("message", response);
  }

  /** 最後の呼び出しに応答する */
  respondToLastCall(result: unknown) {
    const call = this.requests("call").at(-1);
    this.respond({ type: "result", id: call?.type === "call" ? call.id : -1, result });
  }
}

function status(state: RecordIndexRootState): RecordIndexStatus {
  return {
    instanceId: 1,
    writable: true,
    roots: [
      {
        id: "0",
        path: "/records",
        options: { autoUpdate: true },
        state,
        progress: { scannedDirectories: 1, indexedFiles: 2, pendingFiles: 3 },
        gameCount: 10,
        errorCount: 0,
        diskUsage: 0,
        rebuilding: false,
        paused: false,
      },
    ],
  };
}

describe("background/record-index/process", () => {
  let hosts: FakeUtilityProcess[];

  beforeEach(() => {
    mockLog.getAppLogger.mockReturnValue(getNopLogger());
    hosts = [];
    vi.mocked(utilityProcess.fork).mockImplementation(() => {
      const host = new FakeUtilityProcess();
      hosts.push(host);
      return host as never;
    });
    fs.mkdirSync(getRecordIndexBaseDir(), { recursive: true });
    fs.writeFileSync(
      path.join(getRecordIndexBaseDir(), "roots.json"),
      JSON.stringify({ nextId: 1, roots: [{}] }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    fs.rmSync(getRecordIndexBaseDir(), { recursive: true });
  });

  it("restarts the host and resets the status after a crash", async () => {
    const host = new RecordIndexHost();
    const statuses: RecordIndexStatus[] = [];
    host.onStatus((s) => statuses.push(s));
    await host.startIfNeeded();
    hosts[0].respond({ type: "status", status: status(RecordIndexRootState.UPDATING) });
    const search = host.call("search", "tab", "sfen");
    await vi.waitFor(() => expect(hosts[0].requests("call")).toHaveLength(1));

    hosts[0].emit("exit", 1);
    await expect(search).rejects.toThrow("record index host exited");
    // 「更新中」のまま残さない
    expect(statuses.at(-1)?.roots).toEqual([
      expect.objectContaining({
        state: RecordIndexRootState.IDLE,
        progress: undefined,
        gameCount: 10,
      }),
    ]);
    expect(host.getLastStatus()).toBe(statuses.at(-1));
    // 自動で起動し直す
    await vi.waitFor(() => expect(hosts).toHaveLength(2));
    expect(hosts[1].requests("start")).toHaveLength(1);
    expect(host.running).toBe(true);
  });

  it("does not restart the host endlessly", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const host = new RecordIndexHost();
    await host.startIfNeeded();
    for (let i = 0; i < 3; i++) {
      hosts[i].emit("exit", 1);
      await vi.waitFor(() => expect(hosts).toHaveLength(i + 2));
    }
    hosts[3].emit("exit", 1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(hosts).toHaveLength(4);
    expect(host.running).toBe(false);
    // 次の呼び出しでは起動する
    const call = host.call("getStatus");
    await vi.waitFor(() => expect(hosts[4]?.requests("call")).toHaveLength(1));
    hosts[4].respondToLastCall(status(RecordIndexRootState.IDLE));
    await expect(call).resolves.toMatchObject({ writable: true });
    // 時間が経てば、また自動で起動し直す
    vi.setSystemTime(Date.now() + 2 * 60 * 60 * 1000);
    hosts[4].emit("exit", 1);
    await vi.waitFor(() => expect(hosts).toHaveLength(6));
  });

  it("keeps calls to the new host when the old host exits late", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const host = new RecordIndexHost();
    await host.startIfNeeded();
    const oldCall = host.call("search", "tab", "sfen");
    oldCall.catch(() => undefined);
    const restart = host.restart();
    expect(hosts[0].requests("close")).toHaveLength(1);
    // 終了を待っている間の呼び出しは、新しいホストで処理する
    expect(host.running).toBe(false);
    const newCall = host.call("search", "tab", "sfen");
    await vi.advanceTimersByTimeAsync(5000);
    expect(hosts[0].kill).toBeCalledTimes(1);
    await restart;
    vi.useRealTimers();
    await vi.waitFor(() => expect(hosts[1]?.requests("call")).toHaveLength(1));
    expect(hosts).toHaveLength(2);

    hosts[0].emit("exit", 1);
    await expect(oldCall).rejects.toThrow("record index host exited");
    expect(host.running).toBe(true);
    hosts[1].respondToLastCall({ searchId: 1 });
    await expect(newCall).resolves.toEqual({ searchId: 1 });
    expect(hosts).toHaveLength(2);
  });

  it("does not launch the host after close", async () => {
    const host = new RecordIndexHost();
    await host.startIfNeeded();
    const closing = host.close();
    host.callIfRunning("cancelSearch", "tab");
    hosts[0].emit("exit", 0);
    await closing;
    await host.startIfNeeded();
    await expect(host.call("getStatus")).rejects.toThrow("record index host is closed");
    expect(hosts[0].requests("call")).toHaveLength(0);
    expect(hosts).toHaveLength(1);
  });
});
