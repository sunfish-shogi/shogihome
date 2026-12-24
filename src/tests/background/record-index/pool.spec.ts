import path from "node:path";
import { WorkerPool } from "@/background/record-index/pool.js";
import { IndexedGame } from "@/background/record-index/wasm.js";
import { RetryableIndexError } from "@/background/record-index/indexer.js";

const workerPath = path.resolve("src/tests/testdata/record-index/fake-worker.mjs");

describe("record-index/pool", () => {
  it("results, errors, timeouts and crashes", async () => {
    const pool = new WorkerPool({ workerPath, wasmPath: "", size: 2, timeoutMs: 500 });
    try {
      const results = await Promise.all([
        pool.index("a", true),
        pool.index("error", true),
        pool.index("hang", true),
        pool.index("crash", true),
        pool.index("b", true),
        pool.index("c", true),
        pool.index("io-error", true),
        pool.index("hang-parsing", true),
        pool.index("slow", true),
      ]);
      expect((results[0] as IndexedGame).black).toBe("a");
      expect((results[1] as Error).message).toBe("parse error");
      expect(results[1]).not.toBeInstanceOf(RetryableIndexError);
      expect(results[6]).toBeInstanceOf(RetryableIndexError);
      // 読み込みが終わらない場合や異常終了した場合は、一時的な可能性があるため次のスキャンで読み直す
      expect((results[2] as Error).message).toBe("timed out while reading the file");
      expect(results[2]).toBeInstanceOf(RetryableIndexError);
      expect((results[3] as Error).message).toMatch(/worker exited/);
      expect(results[3]).toBeInstanceOf(RetryableIndexError);
      // 解析が終わらない場合は、内容が原因とみなして読み直さない
      expect((results[7] as Error).message).toBe("timed out");
      expect(results[7]).not.toBeInstanceOf(RetryableIndexError);
      // 上限は読み込みと解析のそれぞれに適用する
      expect((results[8] as IndexedGame).black).toBe("slow");
      // 時間を超えたワーカーや異常終了したワーカーは作り直される
      expect((results[4] as IndexedGame).black).toBe("b");
      expect((results[5] as IndexedGame).black).toBe("c");
      expect((await pool.index("d", true)) as IndexedGame).toMatchObject({ black: "d" });
    } finally {
      await pool.close();
    }
    expect(await pool.index("e", true)).toBeInstanceOf(RetryableIndexError);
  });
});
