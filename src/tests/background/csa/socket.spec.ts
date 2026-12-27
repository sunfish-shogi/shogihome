// @vitest-environment node
import net, { AddressInfo } from "node:net";
import { Socket } from "@/background/csa/socket.js";

// 実際に TCP で接続して確認する。捕捉されない例外が発生した場合は Vitest がエラーとして報告する。
describe("background/csa/socket", () => {
  let server: net.Server;
  let port: number;
  let accepted: net.Socket[];

  beforeEach(async () => {
    accepted = [];
    server = net.createServer((socket) => {
      socket.on("error", () => {});
      accepted.push(socket);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterEach(async () => {
    accepted.forEach((socket) => socket.destroy());
    if (server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  function connect() {
    const handlers = {
      onConnect: vi.fn(),
      onError: vi.fn(),
      onFIN: vi.fn(),
      onClose: vi.fn(),
      onRead: vi.fn(),
    };
    return { socket: new Socket("127.0.0.1", port, handlers), handlers };
  }

  it("read/write/end", async () => {
    const { socket, handlers } = connect();
    await vi.waitFor(() => expect(accepted).toHaveLength(1));
    await vi.waitFor(() => expect(handlers.onConnect).toBeCalledTimes(1));
    const received = vi.fn();
    accepted[0].on("data", (data) => received(String(data)));
    socket.write("LOGIN user pass");
    await vi.waitFor(() => expect(received).toBeCalledWith("LOGIN user pass\n"));
    accepted[0].write("LOGIN:user OK\n");
    await vi.waitFor(() => expect(handlers.onRead).toBeCalledWith("LOGIN:user OK"));
    socket.end();
    await vi.waitFor(() => expect(handlers.onClose).toBeCalledWith(false));
    expect(handlers.onError).not.toBeCalled();
  });

  it("connection refused", async () => {
    await new Promise((resolve) => server.close(resolve));
    const { handlers } = connect();
    await vi.waitFor(() => expect(handlers.onClose).toBeCalledWith(true));
    expect(handlers.onError).toBeCalledTimes(1);
    expect(handlers.onError.mock.calls[0][0]).toMatchObject({ code: "ECONNREFUSED" });
    expect(handlers.onConnect).not.toBeCalled();
  });

  it("connection reset", async () => {
    const { handlers } = connect();
    await vi.waitFor(() => expect(accepted).toHaveLength(1));
    await vi.waitFor(() => expect(handlers.onConnect).toBeCalledTimes(1));
    accepted[0].resetAndDestroy();
    await vi.waitFor(() => expect(handlers.onClose).toBeCalledWith(true));
    expect(handlers.onError).toBeCalledTimes(1);
    expect(handlers.onError.mock.calls[0][0]).toMatchObject({ code: "ECONNRESET" });
  });

  it("destroy before connected", async () => {
    const { socket, handlers } = connect();
    socket.destroy();
    await vi.waitFor(() => expect(handlers.onClose).toBeCalledWith(false));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(handlers.onConnect).not.toBeCalled();
    expect(handlers.onError).not.toBeCalled();
  });
});
