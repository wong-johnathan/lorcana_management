export type DisplayQuote = { currency: string; usdRate: number; date: string };
export function getDisplayQuote(): DisplayQuote | null {
  try {
    const quote = JSON.parse(localStorage.getItem("collectorRateQuote") ?? "null") as DisplayQuote|null;
    if (!quote || !["SGD","EUR","GBP"].includes(quote.currency) || !Number.isFinite(quote.usdRate) || quote.usdRate<=0 || !Number.isFinite(Date.parse(quote.date)) || Date.now()-Date.parse(quote.date)>7*86400000) return null;
    return quote;
  } catch { return null; }
}
// Conversion is display-only; CSVs, input thresholds and balances remain USD.
export function displayUsd(value: number, group = false): string {
  const quote = getDisplayQuote();
  const original = group ? new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(value) : (value<0?"-":"")+"$"+Math.abs(value).toFixed(2);
  if(!quote) return original;
  return new Intl.NumberFormat("en-SG",{style:"currency",currency:quote.currency,currencyDisplay:"code",useGrouping:group}).format(value*quote.usdRate);
}
