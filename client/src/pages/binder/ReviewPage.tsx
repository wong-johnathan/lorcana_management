import { useEffect, useRef, useState, type ReactNode } from "react";
import { cards } from "../../services/api";
import type { BinderCard } from "../../types/binder";
import { cardArtUrl, fallbackCardImage } from "../../utils/cardImages";
import { SELLING_FINISHES, type SellingFinish } from "../../utils/sellingPrices";
import { Icon } from "./Icons";
import { PhotoPreview } from "./PhotoPreview";
import { cardName, dollars, exportCsv, priceRow, selectCard, validMultiplier, type Photo, type Row } from "./review";

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return <dialog ref={dialog} aria-label={title} onCancel={close} className="ink-dialog">
    <div className="ink-bar">
      <h2>{title}</h2>
      <button aria-label="Close dialog" className="ink-icon" onClick={close}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}

function CardImage({ card }: { card?: BinderCard }) {
  return card && cardArtUrl(card) ? <img key={card.id} loading="lazy" className="binder-card" src={cardArtUrl(card)}
    alt="" onError={event => fallbackCardImage(event, card)} /> : <span className="binder-card">?</span>;
}

function CardPicker({ row, select, close }: { row?: Row; select: (card: BinderCard) => void; close: () => void }) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<BinderCard[]>([]);
  const [status, setStatus] = useState("");
  const search = text.trim();
  useEffect(() => {
    if (!search) return;
    let active = true;
    setStatus("Searching…");
    const timer = window.setTimeout(async () => {
      try {
        const { cards: matches } = await cards.list({ search, limit: "100" });
        if (active) {
          setResults(matches);
          setStatus(matches.length ? "" : "No matches. Try a shorter name.");
        }
      } catch {
        if (active) setStatus("Couldn’t search the catalog. Please try again.");
      }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [search]);
  const options = search ? results : row?.candidates;
  return <Dialog title={row ? "Choose printing" : "Add a card"} close={close}>
    {row && <p>{row.title} · {row.quantity} {row.quantity === "1" ? "copy" : "copies"}</p>}
    <input aria-label="Search catalog" type="search" placeholder="Search by name or subtitle" autoComplete="off"
      value={text} onChange={event => setText(event.target.value)} />
    {search && status ? <p role="status">{status}</p> : <div className="picker-results">
      {options?.map(card => <button className="card-option" key={card.id} onClick={() => select(card)}>
        <CardImage card={card} />
        <span><strong>{cardName(card)}</strong><small>{card.cardNumber} · {card.rarity}</small>
          <small>{card.setName}</small></span>
        {row?.card?.id === card.id && <Icon name="check" />}
      </button>)}
    </div>}
  </Dialog>;
}

function saveCsv(rows: Row[]) {
  const link = document.createElement("a");
  link.download = "binder-cards.csv";
  link.href = URL.createObjectURL(new Blob([exportCsv(rows)], { type: "text/csv;charset=utf-8" }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

type Props = {
  rows: Row[];
  photos: Photo[];
  onChange: (rows: Row[]) => void;
  onBack: () => void;
  onReset: () => void;
};

export default function Review({ rows, photos, onChange, onBack, onReset }: Props) {
  const [multiplier, setMultiplier] = useState("1");
  const [picker, setPicker] = useState<{ row?: Row }>();
  const [viewing, setViewing] = useState<number>();
  const [message, setMessage] = useState("");
  const prices = rows.map(priceRow);
  const total = prices.reduce((sum, p) => sum + (p.cents ?? 0n), 0n);
  const copies = rows.reduce((sum, row, i) => sum + (prices[i].validQuantity ? Number(row.quantity) : 0), 0);
  const unpriced = prices.filter(p => p.cents === null).length;
  const invalid = prices.some(p => !p.valid);
  const unscanned = photos.filter(p => !p.pockets).length;
  const empty = photos.flatMap((p, i) => p.pockets?.length === 0 ? [i + 1] : []);

  function update(row: Row, edits: Partial<Row>) {
    onChange(rows.map(r => row === r ? { ...r, ...edits } : r));
    setMessage("");
  }

  function choose(card: BinderCard, row?: Row, finish?: SellingFinish) {
    const updated = selectCard(rows, card, row, finish);
    const merged = updated.length < rows.length + (row ? 0 : 1);
    setMessage(merged ? `Combined copies of ${cardName(card)} using the existing row’s multiplier.` : "");
    onChange(updated);
    setPicker(undefined);
  }

  return <section aria-label="Binder review">
    <div className="ink-panel review-panel">
      <div className="ink-bar review-summary">
        <div>
          <h2>{copies} {copies === 1 ? "card" : "cards"} <span>in {rows.length} {rows.length === 1 ? "row" : "rows"}</span></h2>
          <p>Matching copies are combined across photos.</p>
        </div>
        <div className="binder-total">
          <small>{unpriced ? "Priced subtotal" : "Estimated total"} · USD</small>
          <strong>{unpriced === rows.length ? "—" : "$" + dollars(total)}</strong>
        </div>
      </div>
      <div className="ink-bar review-tools">
        <div className="ink-multiplier">
          <label htmlFor="bulk-multiplier">TCG multiplier</label>
          <span>×</span><input id="bulk-multiplier" type="number" inputMode="decimal" min="0" max="1000" step="any"
            aria-invalid={!validMultiplier(multiplier)} value={multiplier} onChange={e => setMultiplier(e.target.value)} />
          <button className="ink-link" disabled={!validMultiplier(multiplier) || !rows.length}
            onClick={() => { onChange(rows.map(row => ({ ...row, multiplier }))); setMessage("Multiplier applied to all rows."); }}>
            Apply to all</button>
        </div>
        <button className="ink-link" onClick={() => setPicker({})}><Icon name="add" />Add card</button>
      </div>
      <div className="review-messages" role="status">
        {!!unscanned && <p>{unscanned} unscanned {unscanned === 1 ? "photo" : "photos"} excluded. <button className="ink-link" onClick={onBack}>Return to photos</button></p>}
        {!!empty.length && <p>No cards detected in {empty.length === 1 ? "photo" : "photos"} {empty.join(", ")}.</p>}
        {!!unpriced && <p>{unpriced} {unpriced === 1 ? "row is" : "rows are"} excluded from the total. Check printings, prices and inputs.</p>}
        {invalid && <p className="ink-error">Enter a whole quantity from 1 to 9,999 and a multiplier from 0 to 1,000.</p>}
        {message && <p>{message}</p>}
      </div>
      {rows.length === 0 ? <div className="empty-rows">Add cards manually or try another photo.</div> :
        <div className="binder-grid column-head" aria-hidden="true">
          <span>Card &amp; printing</span><span>Finish</span><span>TCG market</span><span>Quantity</span><span>Multiplier</span><span>Total</span>
        </div>}
      {rows.map((row, index) => {
        const { variants, validQuantity, market, unit, cents } = prices[index];
        return <article key={row.id} className="binder-grid binder-row" aria-label={row.title}>
          <div className="binder-identity">
            <CardImage card={row.card} />
            <div>
              <strong>{row.title}</strong>
              <button className={`ink-link ${row.card ? "" : "choose-card"}`}
                aria-label={`Choose printing for ${row.title}`} onClick={() => setPicker({ row })}>
                {row.card ? row.card.cardNumber : "Choose printing"} <Icon name="edit" />
              </button>
              <div className="photo-links">
                {row.pages.map(i => <button key={i} onClick={() => setViewing(i)}>Photo {i + 1}</button>)}
              </div>
            </div>
          </div>
          <div className="finish"><small>Finish</small>
            {variants.length > 1 ?
              <select value={row.finish} aria-label={`Finish for ${row.title}`}
                onChange={e => choose(row.card!, row, e.target.value as SellingFinish)}>
                {variants.map(v => <option key={v.finish} value={v.finish}>{SELLING_FINISHES[v.finish]}</option>)}
              </select> : variants.length ? SELLING_FINISHES[variants[0].finish] : "—"}
          </div>
          <div className="market"><small>TCG market</small>{market != null ? "$" + market.toFixed(2) : row.card ? "No price" : "—"}</div>
          <label className="qty"><small>Quantity</small><input type="number" min="1" max="9999" step="1" inputMode="numeric"
            value={row.quantity} aria-invalid={!validQuantity} aria-label={`Quantity for ${row.title}`}
            onChange={e => update(row, { quantity: e.target.value })} /></label>
          <label className="mult"><small>Multiplier</small><input type="number" min="0" max="1000" step="any" inputMode="decimal"
            value={row.multiplier} aria-invalid={!validMultiplier(row.multiplier)} aria-label={`TCG multiplier for ${row.title}`}
            onChange={e => update(row, { multiplier: e.target.value })} /></label>
          <div className="row-total"><small>Total</small><strong>{cents === null ? "—" : "$" + dollars(cents)}</strong>
            {unit && <span>${unit} each</span>}</div>
          <button className="ink-icon remove-row" aria-label={`Remove ${row.title}`}
            onClick={() => { onChange(rows.filter(r => row !== r)); setMessage(""); }}><Icon name="delete" /></button>
        </article>;
      })}
      <div className="ink-bar table-footer">
        <p>Prices use TCGplayer market in USD. Check finishes against your binder.</p>
        <button className="ink-button primary" onClick={() => saveCsv(rows)} disabled={!rows.length || invalid}>
          <Icon name="download" />Export CSV</button>
      </div>
    </div>
    <div className="ink-bar review-end">
      <button className="ink-link" onClick={onBack}><Icon name="back" />Back to photos</button>
      <button className="ink-link" onClick={() => {
        if (window.confirm("Clear this scan and all review edits?")) onReset();
      }}>Start over</button>
    </div>
    {picker && <CardPicker row={picker.row} close={() => setPicker(undefined)}
      select={card => choose(card, picker.row, picker.row?.card?.id === card.id ? picker.row.finish : undefined)} />}
    {viewing !== undefined && <Dialog title={`Photo ${viewing + 1}`} close={() => setViewing(undefined)}>
      <PhotoPreview image={photos[viewing].image} index={viewing} />
    </Dialog>}
  </section>;
}
