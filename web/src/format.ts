import { UNIT } from "../../client/network.ts";

const twoDecimals = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Contract amounts are far below the limit of exact whole numbers. */
export const toNumber = (value: bigint) => Number(value) / Number(UNIT);
export const money = (value: number) => twoDecimals.format(value);
export const amount = (value: bigint) => money(toNumber(value));
export const units = (value: bigint) => `${amount(value)} units`;
export const rate = (bps: number) => `${bps / 100}%`;
export const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`;
