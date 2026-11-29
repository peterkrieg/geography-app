/**
 * Warm the browser cache (and decode) images and audio before a card needs them, so nothing
 * pops in while you're looking at it.
 */
const seen = new Set<string>();
const keep: HTMLImageElement[] = []; // hold references so decoded images aren't dropped

export function preloadImage(url: string) {
  if (!url || seen.has(url)) return;
  seen.add(url);
  const img = new Image();
  img.decoding = "async";
  img.src = url;
  img.decode().catch(() => {});
  keep.push(img);
  if (keep.length > 120) keep.shift();
}

export function preloadAudio(url: string) {
  if (!url || seen.has(url)) return;
  seen.add(url);
  void fetch(url).catch(() => {});
}
