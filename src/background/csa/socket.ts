import net from "node:net";
import { createInterface as readline, Interface as Readline } from "node:readline";

type SocketHandlers = {
  onConnect: () => void;
  onError(e: Error): void;
  onFIN(): void;
  onClose(hadError: boolean): void;
  onRead(line: string): void;
};

type SocketOptions = {
  keepaliveInitialDelay: number;
  noDelay: boolean;
};

export class Socket {
  private socket: net.Socket;
  private readline: Readline | null;

  constructor(
    host: string,
    port: number,
    handlers: SocketHandlers,
    options: SocketOptions = { keepaliveInitialDelay: 0, noDelay: true },
  ) {
    this.socket = net
      .createConnection(
        {
          port: port,
          host: host,
        },
        handlers.onConnect,
      )
      .setKeepAlive(true, options.keepaliveInitialDelay * 1e3)
      .setNoDelay(options.noDelay)
      .on("error", handlers.onError)
      .on("end", handlers.onFIN)
      .on("close", (hadError) => {
        this.closeReadline();
        handlers.onClose(hadError);
      });
    this.readline = readline(this.socket);
    this.readline.on("line", handlers.onRead);
    // readline はソケットのエラーを自身の error イベントとしても発生させる。購読しないと
    // 未捕捉の例外になる。エラーは上の handlers.onError で通知済みのため何もしない。
    this.readline.on("error", () => {});
  }

  write(line: string): void {
    this.socket.write(line + "\n");
  }

  end(): void {
    this.socket.end();
  }

  /**
   * 送信中のデータや接続の完了を待たずに切断する。
   */
  destroy(): void {
    this.socket.destroy();
  }

  private closeReadline(): void {
    if (this.readline) {
      this.readline.close();
      this.readline = null;
    }
  }
}
