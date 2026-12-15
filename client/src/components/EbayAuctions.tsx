import { useEffect } from "react";

const grade10 = "https://www.ebay.com.sg/sch/i.html?_nkw=lorcana&_sacat=0&_from=R40&LH_Auction=1&_sop=1&LH_PrefLoc=2&rt=nc&_udlo=19&Grade=10&_dcat=183454";
const psa10 = new URL(grade10);
psa10.searchParams.set("_nkw", 'lorcana "PSA 10"');

export function Psa10Redirect() {
  useEffect(() => { window.location.replace(psa10.href); }, []);
  return <a href={psa10.href} className="block p-4 text-amber-300 underline">Open PSA 10 slabs on eBay Singapore</a>;
}

export function EbayAuctions() {
  return (
    <div role="group" aria-label="eBay Singapore auctions" className="flex flex-wrap items-center gap-2 text-xs">
      <span className="text-gray-400">eBay SG auctions</span>
      <a href="/psa10" target="_blank" rel="noopener noreferrer"
        title="Lorcana PSA 10 auctions ending soonest on eBay Singapore"
        className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 font-medium text-amber-200 hover:bg-amber-500/20">
        PSA 10 slabs <span aria-hidden="true">↗</span>
      </a>
      <a href={grade10} target="_blank" rel="noopener noreferrer"
        className="py-2 text-gray-300 hover:text-white hover:underline">
        All Grade 10 <span aria-hidden="true">↗</span>
      </a>
    </div>
  );
}
