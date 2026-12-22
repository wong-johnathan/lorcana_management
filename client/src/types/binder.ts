import type { Card } from "./index";

export type BinderCard = Pick<Card, "id" | "externalId" | "name" | "subtitle" | "cardNumber" |
  "setCode" | "setName" | "rarity" | "foilTypes" | "imageUrl" | "prices">;

export type Pocket = {
  detection: {
    name: string; subtitle: string; setCode: string; number: string; uncertain: boolean;
    inkCost?: number; strength?: number; willpower?: number; ability?: string;
  };
  match?: {
    reason: "title" | "name" | "number" | "details" | "conflict" | "ambiguous" | "unmatched";
    matched: string[];
    conflicts: string[];
  };
  candidates: BinderCard[];
  confident: boolean;
  visualIds?: string[];
};
