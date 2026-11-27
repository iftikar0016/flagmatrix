import { useEffect, useMemo, useState } from 'react';
import { device, track, type ExpressPayConfig, type ShopFlags } from './flags';
import { PRODUCTS, byId, money } from './products';

type Cart = Record<string, number>;
type Route = 'home' | 'cart' | 'details' | 'pay' | 'success';

const routeFromHash = (): Route => {
  const h = location.hash.replace(/^#\/?/, '');
  return (['cart', 'details', 'pay', 'success'].includes(h) ? h : 'home') as Route;
};
const go = (r: Route) => {
  location.hash = r === 'home' ? '/' : `/${r}`;
  window.scrollTo(0, 0);
};

function useRoute() {
  const [route, setRoute] = useState<Route>(routeFromHash);
  useEffect(() => {
    const on = () => setRoute(routeFromHash());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

function useIsMobile() {
  const [m, setM] = useState(device() === 'mobile');
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

export default function App({ flags }: { flags: ShopFlags }) {
  const route = useRoute();
  const isMobile = useIsMobile();
  const [cart, setCart] = useState<Cart>(() => JSON.parse(sessionStorage.getItem('pebble-cart') || '{}'));
  useEffect(() => sessionStorage.setItem('pebble-cart', JSON.stringify(cart)), [cart]);
  const [promoClosed, setPromoClosed] = useState(false);

  const count = Object.values(cart).reduce((a, b) => a + b, 0);
  const subtotal = Object.entries(cart).reduce((s, [id, q]) => s + byId(id).price * q, 0);
  const shipping = subtotal >= 50 || subtotal === 0 ? 0 : 6;
  const total = subtotal + shipping;

  useEffect(() => {
    document.documentElement.dataset.theme = flags.darkMode ? 'dark' : 'light';
  }, [flags.darkMode]);

  const tallPinned = flags.promoBanner === 'tall' && isMobile && !promoClosed;
  const stickyBar = flags.stickyCheckoutBar && route === 'pay';
  useEffect(() => {
    document.body.classList.toggle('pad-promo', tallPinned);
    document.body.classList.toggle('pad-sticky', stickyBar);
  }, [tallPinned, stickyBar]);

  const add = (id: string) => setCart((c) => ({ ...c, [id]: (c[id] || 0) + 1 }));
  const setQty = (id: string, q: number) =>
    setCart((c) => {
      const n = { ...c };
      if (q <= 0) delete n[id];
      else n[id] = q;
      return n;
    });

  const pay = () => {
    track('purchase_click', total);
    setCart({});
    go('success');
  };

  return (
    <div className="app">
      <header className="top">
        <a className="logo" href="#/" onClick={() => window.scrollTo(0, 0)}>
          <span className="logo-mark" />
          Pebble Goods
        </a>
        <nav>
          <a href="#/">Shop</a>
          <a className="cart-link" href="#/cart" aria-label={`Cart, ${count} items`}>
            Cart {count > 0 && <span className="badge">{count}</span>}
          </a>
        </nav>
      </header>

      {flags.promoBanner === 'short' && (
        <div className="promo-short">Winter sale: 20% off everything with code <b>SNOW</b></div>
      )}
      {flags.promoBanner === 'tall' && !promoClosed && (
        <aside className={isMobile ? 'promo-tall pinned' : 'promo-tall'} data-testid="promo-tall" aria-label="Winter sale banner">
          <button className="promo-close" aria-label="Close promotion" onClick={() => setPromoClosed(true)}>×</button>
          <div className="promo-kicker">Winter sale</div>
          <div className="promo-title">20% off everything</div>
          <p>Use code <b>SNOW</b> at checkout. Ends Sunday.</p>
          <a className="btn btn-light" href="#/">Shop the sale</a>
        </aside>
      )}

      <main className="main">
        {route === 'home' && <Home onAdd={add} />}
        {route === 'cart' && <CartPage cart={cart} setQty={setQty} subtotal={subtotal} shipping={shipping} total={total} freeShipping={flags.freeShippingBar} sticky={stickyBar} />}
        {route === 'details' && (
          <>
            <Steps at={2} />
            {flags.newCheckoutForm ? <NewCheckoutForm express={flags.expressPay} total={total} /> : <ClassicCheckoutForm express={flags.expressPay} />}
          </>
        )}
        {route === 'pay' && <PayPage total={total} cart={cart} sticky={stickyBar} onPay={pay} />}
        {route === 'success' && <Success />}
      </main>

      {stickyBar && (
        <div className="sticky-bar" data-testid="sticky-checkout-bar">
          <div>
            <div className="muted small">Total</div>
            <div className="sticky-total">{money(total)}</div>
          </div>
          {route === 'cart' ? (
            <button className="btn btn-primary" disabled={count === 0} onClick={() => go('details')}>Checkout</button>
          ) : (
            <button className="btn btn-primary" onClick={pay}>Pay now <span className="btn-amount">{money(total)}</span></button>
          )}
        </div>
      )}
      <footer className="foot">Pebble Goods is a demo shop for FlagMatrix. Nothing here is for sale.</footer>
    </div>
  );
}

function Home({ onAdd }: { onAdd: (id: string) => void }) {
  const [added, setAdded] = useState<string | null>(null);
  return (
    <>
      <section className="hero">
        <h1>Good things, made to last.</h1>
        <p className="muted">Small-batch goods for the home and the road.</p>
      </section>
      <section className="grid">
        {PRODUCTS.map((p) => (
          <article key={p.id} className="card">
            <div className="art" style={{ background: `linear-gradient(135deg, ${p.tint[0]}, ${p.tint[1]})` }}>{p.art}</div>
            <div className="card-body">
              <div className="card-row">
                <h3>{p.name}</h3>
                <span className="price">{money(p.price)}</span>
              </div>
              <p className="muted small">{p.blurb}</p>
              <button className="btn btn-primary btn-block" onClick={() => { onAdd(p.id); setAdded(p.id); }} aria-label={`Add ${p.name} to cart`}>
                {added === p.id ? 'Added ✓' : 'Add to cart'}
              </button>
            </div>
          </article>
        ))}
      </section>
    </>
  );
}

function Steps({ at }: { at: 1 | 2 | 3 }) {
  return (
    <ol className="steps">
      {['Cart', 'Details', 'Payment'].map((s, i) => (
        <li key={s} className={i + 1 < at ? 'done' : i + 1 === at ? 'now' : ''}>
          <span>{i + 1}</span>
          {s}
        </li>
      ))}
    </ol>
  );
}

function CartPage(props: { cart: Cart; setQty: (id: string, q: number) => void; subtotal: number; shipping: number; total: number; freeShipping: string | null; sticky: boolean }) {
  const items = Object.entries(props.cart);
  const toFree = Math.max(0, 50 - props.subtotal);
  return (
    <>
      <Steps at={1} />
      <div className="two-col">
        <section className="panel">
          <h2>Your cart</h2>
          {props.freeShipping && (
            <div className="ship-bar">
              <div className="small">{toFree > 0 ? `${money(toFree)} away from free shipping` : 'You get free shipping'}</div>
              <div className="ship-track"><div style={{ width: `${Math.min(100, (props.subtotal / 50) * 100)}%` }} /></div>
              <div className="muted small">{props.freeShipping}</div>
            </div>
          )}
          {items.length === 0 && <p className="muted">Your cart is empty. <a href="#/">Keep shopping</a></p>}
          {items.map(([id, q]) => {
            const p = byId(id);
            return (
              <div key={id} className="line">
                <div className="line-art" style={{ background: `linear-gradient(135deg, ${p.tint[0]}, ${p.tint[1]})` }}>{p.art}</div>
                <div className="grow">
                  <div className="strong">{p.name}</div>
                  <div className="muted small">{money(p.price)}</div>
                </div>
                <div className="qty">
                  <button aria-label="Fewer" onClick={() => props.setQty(id, q - 1)}>−</button>
                  <span>{q}</span>
                  <button aria-label="More" onClick={() => props.setQty(id, q + 1)}>+</button>
                </div>
              </div>
            );
          })}
        </section>
        <Summary subtotal={props.subtotal} shipping={props.shipping} total={props.total}>
          {!props.sticky && (
            <button className="btn btn-primary btn-block" disabled={items.length === 0} onClick={() => go('details')}>Checkout</button>
          )}
        </Summary>
      </div>
    </>
  );
}

function Summary({ subtotal, shipping, total, children }: { subtotal: number; shipping: number; total: number; children?: React.ReactNode }) {
  return (
    <aside className="panel summary">
      <h2>Summary</h2>
      <div className="row"><span className="muted">Subtotal</span><span>{money(subtotal)}</span></div>
      <div className="row"><span className="muted">Shipping</span><span>{shipping === 0 ? 'Free' : money(shipping)}</span></div>
      <div className="row total"><span>Total</span><span>{money(total)}</span></div>
      {children}
    </aside>
  );
}

const Field = ({ label, name, type = 'text', placeholder, autoComplete }: { label: string; name: string; type?: string; placeholder?: string; autoComplete?: string }) => (
  <label className="field">
    <span>{label}</span>
    <input name={name} type={type} placeholder={placeholder} autoComplete={autoComplete} required />
  </label>
);

function ClassicCheckoutForm({ express }: { express: ExpressPayConfig | null }) {
  return (
    <form className="panel form" onSubmit={(e) => { e.preventDefault(); go('pay'); }}>
      {express && (
        <button type="button" className="btn btn-express btn-block" onClick={() => go('pay')}>{express.label}</button>
      )}
      <h2>Shipping details</h2>
      <div className="form-grid">
        <Field label="Full name" name="name" autoComplete="name" />
        <Field label="Email" name="email" type="email" autoComplete="email" />
        <Field label="Address" name="address" autoComplete="street-address" />
        <Field label="City" name="city" autoComplete="address-level2" />
      </div>
      <button className="btn btn-primary" type="submit">Continue to payment</button>
    </form>
  );
}

/** The redesigned form (flag new_checkout_form). It lists each express provider from the express_pay config. */
function NewCheckoutForm({ express, total }: { express: ExpressPayConfig | null; total: number }) {
  // Planted bug: the one_tap config has no `providers`, and this line assumes it always does.
  const providers = express ? express.providers!.map((p) => ({ id: p, name: PROVIDER_NAMES[p] ?? p })) : [];
  return (
    <form className="panel form form-new" onSubmit={(e) => { e.preventDefault(); go('pay'); }}>
      <div className="form-new-head">
        <h2>Checkout</h2>
        <span className="pill">{money(total)}</span>
      </div>
      {express && (
        <div className="express">
          <div className="muted small">{express.label}</div>
          <div className="express-row">
            {providers.map((p) => (
              <button type="button" key={p.id} className="btn btn-express" onClick={() => go('pay')}>{p.name}</button>
            ))}
          </div>
          <div className="divider"><span>or enter your details</span></div>
        </div>
      )}
      <fieldset>
        <legend>Contact</legend>
        <Field label="Full name" name="name" autoComplete="name" />
        <Field label="Email" name="email" type="email" autoComplete="email" />
      </fieldset>
      <fieldset>
        <legend>Delivery</legend>
        <Field label="Address" name="address" autoComplete="street-address" />
        <Field label="City" name="city" autoComplete="address-level2" />
      </fieldset>
      <button className="btn btn-primary btn-block" type="submit">Continue to payment</button>
    </form>
  );
}
const PROVIDER_NAMES: Record<string, string> = { card: 'Card', paypal: 'PayPal', applepay: 'Apple Pay' };

function PayPage({ total, cart, sticky, onPay }: { total: number; cart: Cart; sticky: boolean; onPay: () => void }) {
  const lines = useMemo(() => Object.entries(cart), [cart]);
  return (
    <>
      <Steps at={3} />
      <div className="two-col">
        <section className="panel">
          <h2>Payment</h2>
          <div className="card-preview">
            <div className="small">Demo card</div>
            <div className="card-number">4242 4242 4242 4242</div>
            <div className="small">12 / 29 · CVC 123</div>
          </div>
          <p className="muted small">This is a demo. No payment is taken.</p>
          {!sticky && (
            <button className="btn btn-primary btn-block btn-lg" onClick={onPay}>Pay now <span className="btn-amount">{money(total)}</span></button>
          )}
        </section>
        <aside className="panel summary">
          <h2>Order</h2>
          {lines.map(([id, q]) => (
            <div key={id} className="row"><span className="muted">{q} × {byId(id).name}</span><span>{money(byId(id).price * q)}</span></div>
          ))}
          <div className="row total"><span>Total</span><span>{money(total)}</span></div>
        </aside>
      </div>
    </>
  );
}

function Success() {
  return (
    <section className="panel success">
      <div className="check">✓</div>
      <h2>Order confirmed</h2>
      <p className="muted">Thanks! A receipt is on its way to your inbox.</p>
      <a className="btn btn-primary" href="#/">Back to the shop</a>
    </section>
  );
}
