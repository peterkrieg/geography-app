import type { Country } from "../shared/data-types";
import { flagUrl } from "../lib/data";

export function Flag({ country, height = 48, className = "" }: { country: Country; height?: number; className?: string }) {
  if (!country.flag) return null;
  return (
    <img
      src={flagUrl(country)}
      alt=""
      draggable={false}
      className={`flag-img inline-block ${className}`}
      style={{ height, width: height * country.flag.aspect }}
    />
  );
}
