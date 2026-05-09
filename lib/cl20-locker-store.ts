import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ethers } from "ethers";

export type LockerRecord = {
  networkId?: string;
  owner: string;
  lockerAddress: string;
  lockId: string;
  txHash?: string;
  explorerUrl?: string;
  createdAt?: string;
  createdAtBlock?: number;
  unlockUnixTime: string;
  targetMultipleX100: number;
  ethIn?: string;
  boughtAmount?: string;
  lockedAmount: string;
  baselineQuoteAmount: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  quoteToken: string;
  pairAddress: string;
  status?: "locked" | "unlocked" | "withdrawn";
  lastUnlockTxHash?: string;
  lastVerifiedAt?: string;
};

const STORE_PATH = path.resolve(process.cwd(), "data/lockers.json");
let writeQueue = Promise.resolve();

function lockerKey(record: Pick<LockerRecord, "owner" | "lockerAddress" | "lockId">) {
  return [
    ethers.getAddress(record.owner).toLowerCase(),
    ethers.getAddress(record.lockerAddress).toLowerCase(),
    record.lockId,
  ].join(":");
}

async function readAllLockers() {
  try {
    const raw = await readFile(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as LockerRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeAllLockers(records: LockerRecord[]) {
  await mkdir(path.dirname(STORE_PATH), { recursive: true });
  const tmpPath = `${STORE_PATH}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`;
  await writeFile(tmpPath, `${JSON.stringify(records, null, 2)}\n`, "utf8");
  await rename(tmpPath, STORE_PATH);
}

async function withLockerWrite<T>(task: () => Promise<T>) {
  const next = writeQueue.then(task, task);
  writeQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export async function listLockerRecords(owner?: string) {
  const records = await readAllLockers();
  if (!owner) return records;
  const normalizedOwner = ethers.getAddress(owner).toLowerCase();
  return records.filter((record) => ethers.getAddress(record.owner).toLowerCase() === normalizedOwner);
}

export async function listLockerRecordsForNetwork(owner: string, networkId: string) {
  const records = await listLockerRecords(owner);
  return records.filter((record) => (record.networkId || "sepolia") === networkId);
}

export async function upsertLockerRecord(record: LockerRecord) {
  return withLockerWrite(async () => {
    const records = await readAllLockers();
    const key = lockerKey(record);
    const existingIndex = records.findIndex((item) => lockerKey(item) === key);
    if (existingIndex >= 0) {
      records[existingIndex] = { ...records[existingIndex], ...record };
    } else {
      records.push(record);
    }
    records.sort((a, b) => Number(b.createdAtBlock || 0) - Number(a.createdAtBlock || 0));
    await writeAllLockers(records);
    return record;
  });
}

export async function updateLockerRecord(
  owner: string,
  lockerAddress: string,
  lockId: string,
  patch: Partial<LockerRecord>
) {
  return withLockerWrite(async () => {
    const records = await readAllLockers();
    const key = lockerKey({ owner, lockerAddress, lockId });
    const existingIndex = records.findIndex((item) => lockerKey(item) === key);
    if (existingIndex < 0) return null;

    records[existingIndex] = { ...records[existingIndex], ...patch };
    await writeAllLockers(records);
    return records[existingIndex];
  });
}
