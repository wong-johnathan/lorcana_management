import type { Card } from "./index";

export type BinderCard = Pick<Card, "id" | "externalId" | "name" | "subtitle" | "cardNumber" |
  "setCode" | "setName" | "rarity" | "foilTypes" | "imageUrl" | "prices">;

export type Pocket = {
  detection: { name: string; subtitle: string; setCode: string; number: string; uncertain: boolean };
  candidates: BinderCard[];
  confident: boolean;
  visualIds?: string[];
};
