export type Pack = "core" | "territories";
export type Kind = "sovereign" | "observer" | "partially-recognized" | "constituent" | "territory" | "disputed";

/** One row of data/entities.yaml */
export interface EntityDef {
  id: string;
  qid: string;
  name: string;
  pack: Pack;
  kind: Kind;
  parent?: string;
}
