import { Client, State } from "@/background/csa/client.js";
import { Socket } from "@/background/csa/socket.js";
import { CSAGameResult, CSASpecialMove } from "@/common/game/csa.js";
import { Color } from "tsshogi";
import * as log4js from "log4js";
import { csaServerSettings } from "@/tests/mock/csa.js";
import { CSAProtocolVersion, CSAServerSettings } from "@/common/settings/csa.js";
import { MockedClass } from "vitest";

vi.mock("@/background/csa/socket.js");

const mockSocket = Socket as MockedClass<typeof Socket>;

const mockGameSummary = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:-",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1sec",
  "Total_Time:600",
  "Byoyomi:10",
  "Least_Time_Per_Move:1",
  "END Time",
  "BEGIN Position",
  "局面1行目",
  "局面2行目",
  "END Position",
  "END Game_Summary",
];

const mockGameSummaryWithIncrement = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:+",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1sec",
  "Total_Time:900",
  "Increment:5",
  "Least_Time_Per_Move:0",
  "END Time",
  "BEGIN Position",
  "局面1行目",
  "局面2行目",
  "END Position",
  "END Game_Summary",
];

const mockGameSummaryWithMoves = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:+",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1sec",
  "Total_Time:900",
  "Increment:5",
  "Least_Time_Per_Move:0",
  "END Time",
  "BEGIN Position",
  "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY",
  "P2 * -HI *  *  *  *  * -KA * ",
  "P3-FU-FU-FU-FU-FU-FU-FU-FU-FU",
  "P4 *  *  *  *  *  *  *  *  * ",
  "P5 *  *  *  *  *  *  *  *  * ",
  "P6 *  *  *  *  *  *  *  *  * ",
  "P7+FU+FU+FU+FU+FU+FU+FU+FU+FU",
  "P8 * +KA *  *  *  *  * +HI * ",
  "P9+KY+KE+GI+KI+OU+KI+GI+KE+KY",
  "P+",
  "P-",
  "+",
  "+2726FU,T12",
  "-3334FU,T6",
  "+7776FU,T5",
  "-8384FU,T7",
  "END Position",
  "END Game_Summary",
];

const mockGameSummary1msec = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:+",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1msec",
  "Total_Time:900000",
  "Increment:5000",
  "Least_Time_Per_Move:0",
  "END Time",
  "BEGIN Position",
  "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY",
  "P2 * -HI *  *  *  *  * -KA * ",
  "P3-FU-FU-FU-FU-FU-FU-FU-FU-FU",
  "P4 *  *  *  *  *  *  *  *  * ",
  "P5 *  *  *  *  *  *  *  *  * ",
  "P6 *  *  *  *  *  *  *  *  * ",
  "P7+FU+FU+FU+FU+FU+FU+FU+FU+FU",
  "P8 * +KA *  *  *  *  * +HI * ",
  "P9+KY+KE+GI+KI+OU+KI+GI+KE+KY",
  "P+",
  "P-",
  "+",
  "+2726FU,T12",
  "-3334FU,T6",
  "+7776FU,T5",
  "-8384FU,T7",
  "END Position",
  "END Game_Summary",
];

const mockGameSummary1min = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:+",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1min",
  "Total_Time:15",
  "Byoyomi:1",
  "Least_Time_Per_Move:0",
  "END Time",
  "BEGIN Position",
  "局面1行目",
  "局面2行目",
  "END Position",
  "END Game_Summary",
];

const mockGameSummaryInvalidPosition = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:-",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time",
  "Time_Unit:1sec",
  "Total_Time:600",
  "Byoyomi:10",
  "Least_Time_Per_Move:1",
  "END Time",
  "BEGIN Position",
  "+2726FU,T12",
  "END Position",
  "END Game_Summary",
];

const mockGameSummaryWithUnequalTime = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:-",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time+",
  "Time_Unit:1sec",
  "Total_Time:300",
  "Byoyomi:10",
  "Least_Time_Per_Move:1",
  "END Time+",
  "BEGIN Time-",
  "Time_Unit:1sec",
  "Total_Time:600",
  "Byoyomi:30",
  "Least_Time_Per_Move:1",
  "END Time-",
  "BEGIN Position",
  "局面1行目",
  "局面2行目",
  "END Position",
  "END Game_Summary",
];

const mockGameSummaryWithUnequalTimeAndIncremnt = [
  "BEGIN Game_Summary",
  "Protocol_Version:1.2",
  "Protocol_Mode:Server",
  "Format:Shogi 1.0",
  "Declaration:Jishogi 1.1",
  "Game_ID:20150505-CSA25-3-5-7",
  "Name+:TANUKI",
  "Name-:KITSUNE",
  "Your_Turn:-",
  "Rematch_On_Draw:NO",
  "To_Move:+",
  "Max_Moves:256",
  "BEGIN Time+",
  "Time_Unit:1sec",
  "Total_Time:300",
  "Increment:5",
  "Delay:1",
  "Least_Time_Per_Move:1",
  "END Time+",
  "BEGIN Time-",
  "Time_Unit:1sec",
  "Total_Time:600",
  "Increment:10",
  "Least_Time_Per_Move:1",
  "END Time-",
  "BEGIN Position",
  "局面1行目",
  "局面2行目",
  "END Position",
  "END Game_Summary",
];

function bindHandlers(client: Client) {
  const handlers = {
    mockOnGameSummary: vi.fn(),
    mockOnReject: vi.fn(),
    mockOnStart: vi.fn(),
    mockOnMove: vi.fn(),
    mockOnGameResult: vi.fn(),
    mockOnClose: vi.fn(),
    mockOnError: vi.fn(),
  };
  client.on("gameSummary", handlers.mockOnGameSummary);
  client.on("reject", handlers.mockOnReject);
  client.on("start", handlers.mockOnStart);
  client.on("move", handlers.mockOnMove);
  client.on("gameResult", handlers.mockOnGameResult);
  client.on("close", handlers.mockOnClose);
  client.on("error", handlers.mockOnError);
  return handlers;
}

describe("background/csa/client", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("singleGame/winByResign", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    expect(mockSocket).toBeCalledTimes(0);
    client.login();
    expect(mockSocket).toBeCalledTimes(1);
    expect(mockSocket.mock.calls[0][0]).toBe("test-server");
    expect(mockSocket.mock.calls[0][1]).toBe(4081);
    const socketHandlers = mockSocket.mock.calls[0][2];
    expect(mockSocket.prototype.write).toBeCalledTimes(0);
    socketHandlers.onConnect();
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    expect(mockSocket.prototype.write.mock.calls[0][0]).toBe("LOGIN TestPlayer test-password");
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 10, delay: 0, increment: 0 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 10, delay: 0, increment: 0 },
        },
      },
      myColor: Color.WHITE,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    expect(mockSocket.prototype.write.mock.calls[1][0]).toBe("AGREE 20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(0);
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 600 },
      white: { time: 600 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T11");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T11");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 589 },
      white: { time: 600 },
    });
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.doMove("-3334FU");
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("-3334FU");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T8");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T8");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 589 },
      white: { time: 592 },
    });
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(0);
    socketHandlers.onRead("%TORYO,T20");
    socketHandlers.onRead("#RESIGN");
    socketHandlers.onRead("#WIN");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][0]).toBe(CSASpecialMove.RESIGN);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][1]).toBe(CSAGameResult.WIN);
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(4);
    expect(mockSocket.prototype.write.mock.calls[3][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
  });

  it("singleGame/loseByResign", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    socketHandlers.onRead("+7776FU,T11");
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.resign();
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("%TORYO");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(0);
    socketHandlers.onRead("%TORYO,T20");
    socketHandlers.onRead("#RESIGN");
    socketHandlers.onRead("#LOSE");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][0]).toBe(CSASpecialMove.RESIGN);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][1]).toBe(CSAGameResult.LOSE);
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(4);
    expect(mockSocket.prototype.write.mock.calls[3][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
  });

  it("singleGame/floodgateComment", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    expect(mockSocket).toBeCalledTimes(0);
    client.login();
    expect(mockSocket).toBeCalledTimes(1);
    expect(mockSocket.mock.calls[0][0]).toBe("test-server");
    expect(mockSocket.mock.calls[0][1]).toBe(4081);
    const socketHandlers = mockSocket.mock.calls[0][2];
    expect(mockSocket.prototype.write).toBeCalledTimes(0);
    socketHandlers.onConnect();
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    expect(mockSocket.prototype.write.mock.calls[0][0]).toBe("LOGIN TestPlayer test-password");
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 10, delay: 0, increment: 0 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 10, delay: 0, increment: 0 },
        },
      },
      myColor: Color.WHITE,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    expect(mockSocket.prototype.write.mock.calls[1][0]).toBe("AGREE 20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(0);
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 600 },
      white: { time: 600 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T11");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T11");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 589 },
      white: { time: 600 },
    });
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.doMove("-3334FU", 45);
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("-3334FU,'* 45");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T8");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T8");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 589 },
      white: { time: 592 },
    });
    socketHandlers.onRead("+2726FU,T6");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(3);
    expect(clientHandlers.mockOnMove.mock.calls[2][0]).toBe("+2726FU,T6");
    expect(clientHandlers.mockOnMove.mock.calls[2][1]).toStrictEqual({
      black: { time: 583 },
      white: { time: 592 },
    });
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    client.doMove("-8384FU", 60, "+2625FU -8485FU +6978KI -4132KI");
    expect(mockSocket.prototype.write).toBeCalledTimes(4);
    expect(mockSocket.prototype.write.mock.calls[3][0]).toBe(
      "-8384FU,'* 60 +2625FU -8485FU +6978KI -4132KI",
    );
    expect(clientHandlers.mockOnMove).toBeCalledTimes(3);
    socketHandlers.onRead("-8384FU,T5");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(4);
    expect(clientHandlers.mockOnMove.mock.calls[3][0]).toBe("-8384FU,T5");
    expect(clientHandlers.mockOnMove.mock.calls[3][1]).toStrictEqual({
      black: { time: 583 },
      white: { time: 587 },
    });
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(0);
    socketHandlers.onRead("%TORYO,T20");
    socketHandlers.onRead("#RESIGN");
    socketHandlers.onRead("#WIN");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][0]).toBe(CSASpecialMove.RESIGN);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][1]).toBe(CSAGameResult.WIN);
    expect(mockSocket.prototype.write).toBeCalledTimes(4);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(5);
    expect(mockSocket.prototype.write.mock.calls[4][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
  });

  it("reject", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    client.reject("20150505-CSA25-3-5-7");
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    expect(mockSocket.prototype.write.mock.calls[1][0]).toBe("REJECT 20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
    socketHandlers.onRead("REJECT:20150505-CSA25-3-5-7 by Player1");
    expect(clientHandlers.mockOnReject).toBeCalledTimes(1);
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
  });

  it("rejectByAnotherPlayer", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    client.agree("20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
    socketHandlers.onRead("REJECT:20150505-CSA25-3-5-7 by Player2");
    expect(clientHandlers.mockOnReject).toBeCalledTimes(1);
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
  });

  it("stop", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    socketHandlers.onRead("+7776FU,T11");
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    client.stop();
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    expect(mockSocket.prototype.write.mock.calls[2][0]).toBe("%CHUDAN");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(0);
    socketHandlers.onRead("#CHUDAN");
    expect(clientHandlers.mockOnGameResult).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][0]).toBe(CSASpecialMove.UNKNOWN);
    expect(clientHandlers.mockOnGameResult.mock.calls[0][1]).toBe(CSAGameResult.CHUDAN);
    expect(mockSocket.prototype.write).toBeCalledTimes(3);
    client.logout();
    expect(mockSocket.prototype.write).toBeCalledTimes(4);
    expect(mockSocket.prototype.write.mock.calls[3][0]).toBe("LOGOUT");
    socketHandlers.onRead("LOGOUT:completed");
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
    expect(clientHandlers.mockOnReject).toBeCalledTimes(0);
  });

  describe("logout/disconnect", () => {
    const gameID = "20150505-CSA25-3-5-7";
    const v121Settings = {
      ...csaServerSettings,
      protocolVersion: CSAProtocolVersion.V121,
      blankLinePing: { initialDelay: 40, interval: 30 },
    };
    const floodgateSettings = {
      ...v121Settings,
      protocolVersion: CSAProtocolVersion.V121_FLOODGATE,
    };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function start(settings: CSAServerSettings) {
      const client = new Client(123, settings, log4js.getLogger());
      const handlers = bindHandlers(client);
      client.login();
      return { client, handlers, socketHandlers: mockSocket.mock.calls[0][2] };
    }

    // 切断した後は、何を受信しても対局を始めず、何も送信しない。
    function assertDisconnected(
      { client, handlers, socketHandlers }: ReturnType<typeof start>,
      sent: number,
    ) {
      expect(client.state).toBe(State.WAITING_CLOSE);
      const received = ["", "LOGIN:TestPlayer OK", ...mockGameSummary, `START:${gameID}`];
      for (const line of [...received, "+7776FU,T11", "#WIN", `REJECT:${gameID} by Player2`]) {
        socketHandlers.onRead(line);
      }
      vi.advanceTimersByTime(100e3);
      client.logout();
      expect(client.state).toBe(State.WAITING_CLOSE);
      expect(mockSocket.prototype.write).toBeCalledTimes(sent);
      expect(handlers.mockOnGameSummary).not.toBeCalled();
      expect(handlers.mockOnStart).not.toBeCalled();
      expect(handlers.mockOnReject).not.toBeCalled();
      expect(handlers.mockOnClose).not.toBeCalled();
      socketHandlers.onClose(false);
      expect(client.state).toBe(State.CLOSED);
      expect(handlers.mockOnClose).toBeCalledTimes(1);
      expect(handlers.mockOnError).not.toBeCalled();
    }

    it.each([
      ["v1.2.1", v121Settings],
      ["floodgate", floodgateSettings],
    ])("connecting/%s", (_, settings) => {
      const context = start(settings);
      context.client.logout();
      expect(mockSocket.prototype.destroy).toBeCalledTimes(1);
      expect(mockSocket.prototype.end).not.toBeCalled();
      assertDisconnected(context, 0);
    });

    it.each([
      ["v1.2.1", v121Settings],
      ["floodgate", floodgateSettings],
    ])("connected/%s", (_, settings) => {
      const context = start(settings);
      context.socketHandlers.onConnect();
      context.client.logout();
      expect(mockSocket.prototype.end).toBeCalledTimes(1);
      assertDisconnected(context, 1);
    });

    it("floodgate/waitingGameSummary", () => {
      const context = start(floodgateSettings);
      context.socketHandlers.onConnect();
      context.socketHandlers.onRead("LOGIN:TestPlayer OK");
      context.client.logout();
      expect(mockSocket.prototype.end).toBeCalledTimes(1);
      assertDisconnected(context, 1);
    });

    it.each(["waitingStart", "waitingReject", "playing"])("v1.2.1/%s", (state) => {
      const context = start(v121Settings);
      const { client, handlers, socketHandlers } = context;
      socketHandlers.onConnect();
      socketHandlers.onRead("LOGIN:TestPlayer OK");
      mockGameSummary.forEach((line) => socketHandlers.onRead(line));
      if (state === "waitingReject") {
        client.reject(gameID);
      } else {
        client.agree(gameID);
      }
      if (state === "playing") {
        socketHandlers.onRead(`START:${gameID}`);
      }
      expect(client.state).toBe(state);
      handlers.mockOnGameSummary.mockClear();
      handlers.mockOnStart.mockClear();
      client.logout();
      expect(mockSocket.prototype.end).toBeCalledTimes(1);
      assertDisconnected(context, 2);
    });

    // ログアウトした後は、サーバーが接続を閉じなくても空行を送信しない。
    it("v1.2.1/blankLinePing", () => {
      const { client, socketHandlers } = start(v121Settings);
      socketHandlers.onConnect();
      socketHandlers.onRead("LOGIN:TestPlayer OK");
      vi.advanceTimersByTime(40e3);
      expect(mockSocket.prototype.write.mock.calls.map(([line]) => line).slice(1)).toEqual([""]);
      client.logout();
      vi.advanceTimersByTime(100e3);
      socketHandlers.onRead("");
      vi.advanceTimersByTime(100e3);
      socketHandlers.onRead("LOGOUT:completed");
      vi.advanceTimersByTime(100e3);
      expect(mockSocket.prototype.write).toBeCalledTimes(3);
      expect(mockSocket.prototype.write).lastCalledWith("LOGOUT");
    });

    // こちらから LOGOUT を送信していない場合も同じ。
    it("v1.2.1/blankLinePing/logoutByServer", () => {
      const { socketHandlers } = start(v121Settings);
      socketHandlers.onConnect();
      socketHandlers.onRead("LOGIN:TestPlayer OK");
      socketHandlers.onRead("LOGOUT:completed");
      vi.advanceTimersByTime(100e3);
      expect(mockSocket.prototype.write).toBeCalledTimes(1);
    });

    it("v1.2.1/gameSummaryAfterLogout", () => {
      const { client, handlers, socketHandlers } = start(v121Settings);
      socketHandlers.onConnect();
      socketHandlers.onRead("LOGIN:TestPlayer OK");
      client.logout();
      expect(client.state).toBe(State.WAITING_LOGOUT);
      // LOGOUT と行き違いで対局条件が届いても対局を始めない。
      mockGameSummary.forEach((line) => socketHandlers.onRead(line));
      expect(client.state).toBe(State.WAITING_LOGOUT);
      expect(handlers.mockOnGameSummary).not.toBeCalled();
      socketHandlers.onRead("LOGOUT:completed");
      expect(client.state).toBe(State.WAITING_CLOSE);
      socketHandlers.onClose(false);
      expect(handlers.mockOnClose).toBeCalledTimes(1);
      expect(handlers.mockOnError).not.toBeCalled();
    });
  });

  it("loginIncorrect", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    expect(clientHandlers.mockOnError).toBeCalledTimes(0);
    expect(mockSocket.prototype.end).toBeCalledTimes(0);
    socketHandlers.onRead("LOGIN:incorrect");
    expect(clientHandlers.mockOnError).toBeCalledTimes(1);
    expect(clientHandlers.mockOnError.mock.calls[0][0].toString()).toBe(
      "Error: CSAサーバーへのログインが拒否されました。",
    );
    expect(mockSocket.prototype.end).toBeCalledTimes(1);
    socketHandlers.onClose(false);
    expect(clientHandlers.mockOnError).toBeCalledTimes(2);
    expect(clientHandlers.mockOnError.mock.calls[1][0].toString()).toBe(
      "Error: CSAサーバーへの接続が切れました。",
    );
  });

  it("failedToConnect", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    expect(clientHandlers.mockOnError).toBeCalledTimes(0);
    expect(clientHandlers.mockOnClose).toBeCalledTimes(0);
    socketHandlers.onClose(true);
    expect(clientHandlers.mockOnError).toBeCalledTimes(1);
    expect(clientHandlers.mockOnError.mock.calls[0][0].toString()).toBe(
      "Error: CSAサーバーに接続できませんでした。",
    );
    expect(clientHandlers.mockOnClose).toBeCalledTimes(1);
  });

  it("increment", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummaryWithIncrement) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 900, byoyomi: 0, delay: 0, increment: 5 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 900, byoyomi: 0, delay: 0, increment: 5 },
        },
      },
      myColor: Color.BLACK,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 905 }, // 900 + 5
      white: { time: 905 }, // 900 + 5
    });
    client.doMove("+7776FU");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T11");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T11");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 899 }, // 905 - 11 + 5
      white: { time: 905 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T8");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T8");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 899 },
      white: { time: 902 }, // 905 - 8 + 5
    });
  });

  it("beginPositionWithMoves", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummaryWithMoves) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 900, byoyomi: 0, delay: 0, increment: 5 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 900, byoyomi: 0, delay: 0, increment: 5 },
        },
      },
      myColor: Color.BLACK,
      toMove: Color.BLACK,
      position:
        "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY\n" +
        "P2 * -HI *  *  *  *  * -KA * \n" +
        "P3-FU-FU-FU-FU-FU-FU-FU-FU-FU\n" +
        "P4 *  *  *  *  *  *  *  *  * \n" +
        "P5 *  *  *  *  *  *  *  *  * \n" +
        "P6 *  *  *  *  *  *  *  *  * \n" +
        "P7+FU+FU+FU+FU+FU+FU+FU+FU+FU\n" +
        "P8 * +KA *  *  *  *  * +HI * \n" +
        "P9+KY+KE+GI+KI+OU+KI+GI+KE+KY\n" +
        "P+\n" +
        "P-\n" +
        "+\n" +
        "+2726FU,T12\n" +
        "-3334FU,T6\n" +
        "+7776FU,T5\n" +
        "-8384FU,T7\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 898 }, // 900 + (5 - 12) + (5 - 5) + 5
      white: { time: 902 }, // 900 + (5 - 6) + (5 - 7) + 5
    });
    client.doMove("+7776FU");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T11");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T11");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 892 }, // 898 - 11 + 5
      white: { time: 902 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T8");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T8");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 892 },
      white: { time: 899 }, // 902 - 8 + 5
    });
  });

  it("timeUnit1msec", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary1msec) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: {
            timeUnitMs: 1,
            totalTime: 900 * 1e3,
            byoyomi: 0,
            delay: 0,
            increment: 5 * 1e3,
          },
        },
        white: {
          playerName: "KITSUNE",
          time: {
            timeUnitMs: 1,
            totalTime: 900 * 1e3,
            byoyomi: 0,
            delay: 0,
            increment: 5 * 1e3,
          },
        },
      },
      myColor: Color.BLACK,
      toMove: Color.BLACK,
      position:
        "P1-KY-KE-GI-KI-OU-KI-GI-KE-KY\n" +
        "P2 * -HI *  *  *  *  * -KA * \n" +
        "P3-FU-FU-FU-FU-FU-FU-FU-FU-FU\n" +
        "P4 *  *  *  *  *  *  *  *  * \n" +
        "P5 *  *  *  *  *  *  *  *  * \n" +
        "P6 *  *  *  *  *  *  *  *  * \n" +
        "P7+FU+FU+FU+FU+FU+FU+FU+FU+FU\n" +
        "P8 * +KA *  *  *  *  * +HI * \n" +
        "P9+KY+KE+GI+KI+OU+KI+GI+KE+KY\n" +
        "P+\n" +
        "P-\n" +
        "+\n" +
        "+2726FU,T12\n" +
        "-3334FU,T6\n" +
        "+7776FU,T5\n" +
        "-8384FU,T7\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 898 * 1e3 }, // 900 + (5 - 12) + (5 - 5) + 5
      white: { time: 902 * 1e3 }, // 900 + (5 - 6) + (5 - 7) + 5
    });
    client.doMove("+7776FU");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T11");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T11");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 892 * 1e3 }, // 898 - 11 + 5
      white: { time: 902 * 1e3 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T8");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T8");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 892 * 1e3 },
      white: { time: 899 * 1e3 }, // 902 - 8 + 5
    });
  });

  it("timeUnit1min", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary1min) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 60 * 1e3, totalTime: 15, byoyomi: 1, delay: 0, increment: 0 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 60 * 1e3, totalTime: 15, byoyomi: 1, delay: 0, increment: 0 },
        },
      },
      myColor: Color.BLACK,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart).toBeCalledTimes(1);
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 15 },
      white: { time: 15 },
    });
    client.doMove("+7776FU");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(0);
    socketHandlers.onRead("+7776FU,T60");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][0]).toBe("+7776FU,T60");
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 14 },
      white: { time: 15 },
    });
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    socketHandlers.onRead("-3334FU,T120");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][0]).toBe("-3334FU,T120");
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 14 },
      white: { time: 13 },
    });
  });

  it("decimalConsumedTime", async () => {
    // CSA V3 ではミリ秒を表現するために消費時間に小数を使用できる。
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummary) {
      socketHandlers.onRead(line);
    }
    client.agree("20150505-CSA25-3-5-7");
    socketHandlers.onRead("START:20150505-CSA25-3-5-7");
    expect(clientHandlers.mockOnStart.mock.calls[0][0]).toStrictEqual({
      black: { time: 600 },
      white: { time: 600 },
    });
    socketHandlers.onRead("+7776FU,T11.5");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(1);
    expect(clientHandlers.mockOnMove.mock.calls[0][1]).toStrictEqual({
      black: { time: 588.5 }, // 600 - 11.5
      white: { time: 600 },
    });
    socketHandlers.onRead("-3334FU,T8.25");
    expect(clientHandlers.mockOnMove).toBeCalledTimes(2);
    expect(clientHandlers.mockOnMove.mock.calls[1][1]).toStrictEqual({
      black: { time: 588.5 },
      white: { time: 591.75 }, // 600 - 8.25
    });
  });

  it("rtt", async () => {
    vi.useFakeTimers();
    try {
      const client = new Client(
        123,
        { ...csaServerSettings, blankLinePing: { initialDelay: 40, interval: 60 } },
        log4js.getLogger(),
      );
      bindHandlers(client);
      client.login();
      const socketHandlers = mockSocket.mock.calls[0][2];
      expect(client.rtt).toBeUndefined();

      // LOGIN
      socketHandlers.onConnect();
      vi.advanceTimersByTime(100);
      socketHandlers.onRead("LOGIN:TestPlayer OK");
      expect(client.rtt).toStrictEqual({ lastMs: 100, totalMs: 100, maxMs: 100, count: 1 });

      // 空行 Ping
      vi.advanceTimersByTime(40 * 1e3);
      expect(mockSocket.prototype.write).lastCalledWith("");
      vi.advanceTimersByTime(300);
      socketHandlers.onRead("");
      expect(client.rtt).toStrictEqual({ lastMs: 300, totalMs: 400, maxMs: 300, count: 2 });

      // Ping を送っていないときに受信した空行は計測対象外
      socketHandlers.onRead("");
      expect(client.rtt).toStrictEqual({ lastMs: 300, totalMs: 400, maxMs: 300, count: 2 });

      for (const line of mockGameSummary) {
        socketHandlers.onRead(line);
      }
      client.agree("20150505-CSA25-3-5-7");
      socketHandlers.onRead("START:20150505-CSA25-3-5-7");

      // 相手の指し手は計測対象外
      vi.advanceTimersByTime(5000);
      socketHandlers.onRead("+7776FU,T5");
      expect(client.rtt).toStrictEqual({ lastMs: 300, totalMs: 400, maxMs: 300, count: 2 });

      // 自分の指し手
      client.doMove("-3334FU");
      vi.advanceTimersByTime(80);
      socketHandlers.onRead("-3334FU,T1");
      expect(client.rtt).toStrictEqual({ lastMs: 80, totalMs: 480, maxMs: 300, count: 3 });

      socketHandlers.onRead("+2726FU,T3");
      client.doMove("-8384FU");
      vi.advanceTimersByTime(500);
      socketHandlers.onRead("-8384FU,T1");
      expect(client.rtt).toStrictEqual({ lastMs: 500, totalMs: 980, maxMs: 500, count: 4 });

      // 対局が終わってもリセットしない
      socketHandlers.onRead("%TORYO,T1");
      socketHandlers.onRead("#RESIGN");
      socketHandlers.onRead("#WIN");
      for (const line of mockGameSummary) {
        socketHandlers.onRead(line);
      }
      client.agree("20150505-CSA25-3-5-7");
      socketHandlers.onRead("START:20150505-CSA25-3-5-7");
      expect(client.rtt).toStrictEqual({ lastMs: 500, totalMs: 980, maxMs: 500, count: 4 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("errorOfStartPosition", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    expect(mockSocket).toBeCalledTimes(0);
    client.login();
    expect(mockSocket).toBeCalledTimes(1);
    expect(mockSocket.mock.calls[0][0]).toBe("test-server");
    expect(mockSocket.mock.calls[0][1]).toBe(4081);
    const socketHandlers = mockSocket.mock.calls[0][2];
    expect(mockSocket.prototype.write).toBeCalledTimes(0);
    socketHandlers.onConnect();
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    expect(mockSocket.prototype.write.mock.calls[0][0]).toBe("LOGIN TestPlayer test-password");
    expect(mockSocket.prototype.write).toBeCalledTimes(1);
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummaryInvalidPosition) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(0);
    expect(clientHandlers.mockOnError).toBeCalledTimes(1);
    expect(mockSocket.prototype.write).toBeCalledTimes(2);
    expect(mockSocket.prototype.write.mock.calls[1][0]).toBe("LOGOUT");
  });

  it("unequal_time_settings", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummaryWithUnequalTime) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 300, byoyomi: 10, delay: 0, increment: 0 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 30, delay: 0, increment: 0 },
        },
      },
      myColor: Color.WHITE,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
  });

  it("unequal_time_settings_with_increment", async () => {
    const client = new Client(123, csaServerSettings, log4js.getLogger());
    const clientHandlers = bindHandlers(client);
    client.login();
    const socketHandlers = mockSocket.mock.calls[0][2];
    socketHandlers.onConnect();
    socketHandlers.onRead("LOGIN:TestPlayer OK");
    for (const line of mockGameSummaryWithUnequalTimeAndIncremnt) {
      socketHandlers.onRead(line);
    }
    expect(clientHandlers.mockOnGameSummary).toBeCalledTimes(1);
    expect(clientHandlers.mockOnGameSummary.mock.calls[0][0]).toStrictEqual({
      id: "20150505-CSA25-3-5-7",
      players: {
        black: {
          playerName: "TANUKI",
          time: { timeUnitMs: 1000, totalTime: 300, byoyomi: 0, delay: 1, increment: 5 },
        },
        white: {
          playerName: "KITSUNE",
          time: { timeUnitMs: 1000, totalTime: 600, byoyomi: 0, delay: 0, increment: 10 },
        },
      },
      myColor: Color.WHITE,
      toMove: Color.BLACK,
      position: "局面1行目\n局面2行目\n",
    });
  });
});
