import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import type { Card } from "../types";
import { cards as cardsApi } from "../services/api";
import CardPriceTable from "../components/CardPriceTable";
import CardPriceHistoryChart from "../components/CardPriceHistoryChart";
import ExternalShopLink from "../components/ExternalShopLink";
import { availableInventoryVariants } from "../utils/cardVariants";
import { isIntelligenceRarity } from "../utils/intelligenceRarities";
import { cardImageUrl, fallbackCardImage } from "../utils/cardImages";

export default function CardDetailPage() {
  const { cardId } = useParams<{ cardId: string }>();
  const navigate = useNavigate();
  const [card, setCard] = useState<Card | null>(null);
  const [loading, setLoading] = useState(true);

  const isLoggedIn = !!localStorage.getItem("token");

  useEffect(() => {
    if (!cardId) return;
    cardsApi.get(cardId).then(setCard).catch(() => setCard(null)).finally(() => setLoading(false));
  }, [cardId]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-gray-400">Loading...</div>
      </div>
    );
  }

  if (!card) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <p className="text-gray-400">Card not found</p>
        <button onClick={() => navigate("/database")} className="text-indigo-400 hover:underline text-sm">Back to database</button>
      </div>
    );
  }

  const shortNumber = card.cardNumber.split("•")[0]?.trim() || card.cardNumber;
  const priceHistoryVariants = card.prices.length > 0 ? card.prices.map((price) => price.variant) : ["Normal"];

  return (
    <div className="max-w-5xl mx-auto px-4 py-6">
      {/* Back button */}
      <button onClick={() => navigate(-1)} className="text-sm text-gray-400 hover:text-white mb-4 flex items-center gap-1">
        ← Back
      </button>

      {isLoggedIn && <a href={`/collector?section=wishlist%20%26%20costs&card=${encodeURIComponent(card.id)}`} className="block text-sm text-amber-300 mb-4 hover:underline">Wishlist, goals & purchase cost →</a>}
      {isLoggedIn && isIntelligenceRarity(card.rarity) && <a href={`/intelligence?section=research&card=${encodeURIComponent(card.id)}&variant=${availableInventoryVariants(card)[0]??"normal"}`} className="block text-sm text-amber-300 mb-4 hover:underline">AI Market Intelligence · exact-printing research →</a>}
      {/* Card header + info */}
      <div className="flex flex-col md:flex-row gap-6 mb-8">
        <div className="md:w-1/3 shrink-0">
          {card.imageUrl ? (
            <img src={cardImageUrl(card)} onError={e => fallbackCardImage(e, card)} alt={card.name} className="w-full rounded-xl shadow-lg" />
          ) : (
            <div className="w-full aspect-[2/3] bg-gray-800 rounded-xl flex items-center justify-center text-gray-500">No image</div>
          )}
        </div>

        <div className="flex-1 space-y-4">
          <div>
            <h1 className="text-2xl font-bold">{card.name}</h1>
            {card.subtitle && <p className="text-lg text-gray-400">{card.subtitle}</p>}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Color</span>
              <p className="font-medium">{card.color}</p>
            </div>
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Set</span>
              <p className="font-medium">{card.setName} (set {card.setCode})</p>
            </div>
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Rarity</span>
              <p className="font-medium">{card.rarity}</p>
            </div>
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Ink Cost</span>
              <p className="font-medium">{card.inkCost}</p>
            </div>
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Strength</span>
              <p className="font-medium">{card.strength}</p>
            </div>
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Willpower</span>
              <p className="font-medium">{card.willpower}</p>
            </div>
            {card.lore > 0 && (
              <div className="bg-gray-800/50 rounded-lg p-3">
                <span className="text-gray-500 text-xs block">Lore</span>
                <p className="font-medium">{card.lore}</p>
              </div>
            )}
            <div className="bg-gray-800/50 rounded-lg p-3">
              <span className="text-gray-500 text-xs block">Card #</span>
              <p className="font-medium">{card.cardNumber}</p>
            </div>
          </div>

          {card.types.length > 0 && (
            <div>
              <span className="text-gray-500 text-xs block mb-1">Types</span>
              <div className="flex flex-wrap gap-1.5">
                {card.types.map((t) => (
                  <span key={t} className="text-xs bg-gray-800 text-gray-300 px-2.5 py-1 rounded-full">{t}</span>
                ))}
              </div>
            </div>
          )}

          {card.cardType && (
            <div>
              <span className="text-gray-500 text-xs block">Card Type</span>
              <p className="text-sm font-medium">{card.cardType}</p>
            </div>
          )}

          {card.abilities && (
            <div>
              <span className="text-gray-500 text-xs block mb-1">Abilities</span>
              <p className="text-sm whitespace-pre-wrap bg-gray-800/30 rounded-lg p-3">{card.abilities}</p>
            </div>
          )}

          {card.prices.length > 0 && (
            <div>
              <span className="text-gray-500 text-xs block mb-1">TCGPlayer Market Price</span>
              <CardPriceTable prices={card.prices} />
            </div>
          )}

          <CardPriceHistoryChart cardId={card.id} variants={priceHistoryVariants} />

          {/* Market links */}
          <div className="flex flex-wrap gap-2">
            <a
              href={`https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(`${card.name} - ${card.subtitle} - ${shortNumber}`)}&LH_Sold=1&LH_Complete=1`}
              target="_blank" rel="noopener noreferrer"
              className="text-xs bg-green-700/30 hover:bg-green-700/50 text-green-400 border border-green-700/50 rounded-md px-3 py-1.5 transition-colors"
            >eBay Sold</a>
            <a
              href={`https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(`${card.name} - ${card.subtitle} - ${shortNumber}`)}`}
              target="_blank" rel="noopener noreferrer"
              className="text-xs bg-blue-700/30 hover:bg-blue-700/50 text-blue-400 border border-blue-700/50 rounded-md px-3 py-1.5 transition-colors"
            >eBay Active</a>
            <a
              href={`https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent(`${card.name} - ${card.subtitle} - ${shortNumber}`)}&_sacat=0&_from=R40&rt=nc&LH_Auction=1&_sop=1`}
              target="_blank" rel="noopener noreferrer"
              className="text-xs bg-amber-700/30 hover:bg-amber-700/50 text-amber-400 border border-amber-700/50 rounded-md px-3 py-1.5 transition-colors"
            >eBay Auction ⏳</a>
            <ExternalShopLink
              href={card.tcgPlayerId != null ? `https://www.tcgplayer.com/product/${card.tcgPlayerId}` : null}
              label="TCGPlayer"
              colorClass="bg-purple-700/30 hover:bg-purple-700/50 text-purple-300 border-purple-700/50"
            />
            <ExternalShopLink
              href={card.cardTraderUrl}
              label="CardTrader"
              colorClass="bg-teal-700/30 hover:bg-teal-700/50 text-teal-300 border-teal-700/50"
            />
            <ExternalShopLink
              href={card.cardmarketUrl}
              label="CardMarket"
              colorClass="bg-orange-700/30 hover:bg-orange-700/50 text-orange-300 border-orange-700/50"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
