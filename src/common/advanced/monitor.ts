import { CSAProtocolVersion } from "@/common/settings/csa.js";
import { Command } from "./command.js";

export type MachineSpec = {
  cpuCores: number;
  memory: number;
};

export type OSState = {
  version: string;
  arch: string;
  cpuTotalTime: number;
  cpuIdleTime: number;
  memoryTotal: number;
  memoryFree: number;
};

export function blankOSState(): OSState {
  return {
    version: "-",
    arch: "-",
    cpuTotalTime: 0,
    cpuIdleTime: 0,
    memoryTotal: 0,
    memoryFree: 0,
  };
}

export type USISessionState = {
  sessionID: number;
  uri: string;
  name: string;
  path: string;
  pid?: number;
  stateCode: string;
  lastReceived?: Command;
  lastSent?: Command;
  createdMs: number;
  updatedMs: number;
  closed: boolean;
};

/**
 * CSA サーバーとの往復時間 (RTT) の統計 (セッション全体で累積)
 * 次の応答までの時間を計測する。
 * - LOGIN を送信してから LOGIN:... OK を受信するまで
 * - 自分の指し手を送信してからサーバーのエコーを受信するまで
 * - 空行 Ping を送信してから空行を受信するまで (サーバー側の待ち時間を含む)
 */
export type CSARTTStats = {
  lastMs: number;
  totalMs: number;
  maxMs: number;
  count: number;
};

export type CSASessionState = {
  sessionID: number;
  host: string;
  port: number;
  loginID: string;
  protocolVersion: CSAProtocolVersion;
  stateCode: string;
  lastReceived?: Command;
  lastSent?: Command;
  createdMs: number;
  loggedInMs?: number;
  rtt?: CSARTTStats;
  updatedMs: number;
  closed: boolean;
};

export type SessionStates = {
  os: OSState;
  usiSessions: USISessionState[];
  csaSessions: CSASessionState[];
};
