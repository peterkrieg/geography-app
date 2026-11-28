import type { Country } from "../shared/data-types";
import type { Pin } from "../components/WorldMap";
import { normalize } from "./answer";

/** Is this city the country's capital? Names differ between sources, so also accept a near-identical location. */
export function isCapitalCity(c: Country, city: { name: string; coord: [number, number] }) {
  const cap = c.capital;
  if (!cap) return false;
  if (cap.answers.some((a) => normalize(a) === normalize(city.name))) return true;
  return !!cap.coord && Math.hypot(cap.coord[0] - city.coord[0], cap.coord[1] - city.coord[1]) < 0.12;
}

/** Map pins for a country: a star on the capital and numbered dots on the largest cities. */
export function countryPins(c: Country, topN = 5): Pin[] {
  const pins: Pin[] = [];
  let capitalShown = false;
  c.cities.slice(0, topN).forEach((city, i) => {
    if (isCapitalCity(c, city)) {
      capitalShown = true;
      pins.push({ coord: c.capital?.coord ?? city.coord, label: c.capital?.answers[0] ?? city.name, kind: "capital" });
    } else {
      pins.push({ coord: city.coord, label: city.name, kind: "city", rank: i + 1 });
    }
  });
  if (!capitalShown && c.capital?.coord) pins.push({ coord: c.capital.coord, label: c.capital.answers[0], kind: "capital" });
  return pins;
}
