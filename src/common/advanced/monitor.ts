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
 * 自分の指し手を送信してからサーバーのエコーを受信するまでの時間の統計 (対局ごとにリセット)
 */
export type CSAMoveRTTStats = {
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
  moveRTT?: CSAMoveRTTStats;
  updatedMs: number;
  closed: boolean;
};

export type SessionStates = {
  os: OSState;
  usiSessions: USISessionState[];
  csaSessions: CSASessionState[];
};
