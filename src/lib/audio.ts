import { useSyncExternalStore } from "react";
import type { Pron } from "../shared/data-types";

/** One shared player, so a new name always cuts off the previous one. */
let player: HTMLAudioElement | null = null;
export const audioUrl = (p?: Pron) => (p?.audio ? `/data/audio/${p.audio}` : "");

export function say(p?: Pron) {
  const url = audioUrl(p);
  if (!url) return;
  player ??= new Audio();
  player.pause();
  player.src = url;
  player.currentTime = 0;
  void player.play().catch(() => {}); // blocked until the first tap on some browsers: fine, the 🔊 button still works
}
export const stopSaying = () => player?.pause();

// ---- "Play pronunciations automatically" (per device)
const KEY = "geo.autoplay";
const subs = new Set<() => void>();
export const autoplayEnabled = () => localStorage.getItem(KEY) !== "off";
export function setAutoplay(on: boolean) {
  localStorage.setItem(KEY, on ? "on" : "off");
  subs.forEach((f) => f());
}
export const useAutoplay = () =>
  useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), autoplayEnabled);
