import type { CardType } from "../shared/cards";

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "include",
    headers: { ...(init?.json !== undefined ? { "Content-Type": "application/json" } : {}), ...init?.headers },
    body: init?.json !== undefined ? JSON.stringify(init.json) : init?.body,
  });
  if (!res.ok) throw new ApiError(res.status, (await res.text().catch(() => "")) || res.statusText);
  return res.json() as Promise<T>;
}

export const tz = () => new Date().getTimezoneOffset();

export interface Settings { packs: string[]; cardTypes: CardType[]; newPerDay: number; retention: number }
export interface QueueResponse {
  due: { key: string; fsrs: { dueAt: string; state: number; stability: number; reps: number; lapses: number } }[];
  new: string[];
  newRemaining: number;
  newTotal: number;
  introducedToday: number;
}
export interface CardRow { entity_id: string; card_type: CardType; due: number; state: number; reps: number; lapses: number; stability: number; suspended: number }
export interface HookRow { entity_id: string; fact: string; text: string }
