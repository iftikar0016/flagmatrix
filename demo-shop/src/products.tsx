export interface Product {
  id: string;
  name: string;
  blurb: string;
  price: number;
  tint: [string, string];
  art: JSX.Element;
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const PRODUCTS: Product[] = [
  {
    id: 'mug', name: 'Stoneware Mug', blurb: 'Hand-glazed, 350 ml', price: 18, tint: ['#f6d5c3', '#e9a98b'],
    art: (<svg viewBox="0 0 64 64"><path {...stroke} d="M14 20h30v22a10 10 0 0 1-10 10H24a10 10 0 0 1-10-10z" /><path {...stroke} d="M44 26h4a6 6 0 0 1 0 12h-4" /><path {...stroke} d="M22 8c0 4 4 4 4 8M30 8c0 4 4 4 4 8" /></svg>),
  },
  {
    id: 'headphones', name: 'Studio Headphones', blurb: 'Wireless, 40 h battery', price: 129, tint: ['#cfd8f6', '#8ea2e8'],
    art: (<svg viewBox="0 0 64 64"><path {...stroke} d="M12 38V32a20 20 0 0 1 40 0v6" /><rect {...stroke} x="10" y="36" width="10" height="16" rx="4" /><rect {...stroke} x="44" y="36" width="10" height="16" rx="4" /></svg>),
  },
  {
    id: 'plant', name: 'Fiddle Leaf Fig', blurb: 'Potted, 60 cm', price: 42, tint: ['#cfe8d3', '#86c497'],
    art: (<svg viewBox="0 0 64 64"><path {...stroke} d="M20 40h24l-3 14H23z" /><path {...stroke} d="M32 40V18" /><path {...stroke} d="M32 26c-8 0-12-6-12-12 8 0 12 6 12 12zM32 22c8 0 12-6 12-12-8 0-12 6-12 12z" /></svg>),
  },
  {
    id: 'lamp', name: 'Arc Desk Lamp', blurb: 'Warm dimmable LED', price: 64, tint: ['#f6ebc3', '#e6c86f'],
    art: (<svg viewBox="0 0 64 64"><path {...stroke} d="M18 54h28M24 54l8-26 12-8" /><path {...stroke} d="M38 14l12 8-6 6-12-8z" /><path {...stroke} d="M46 30l-2 6" /></svg>),
  },
  {
    id: 'backpack', name: 'Daypack 18 L', blurb: 'Recycled canvas', price: 79, tint: ['#e0d3f2', '#b096dc'],
    art: (<svg viewBox="0 0 64 64"><rect {...stroke} x="16" y="16" width="32" height="38" rx="9" /><path {...stroke} d="M24 16v-2a8 8 0 0 1 16 0v2M22 36h20v10H22z" /></svg>),
  },
  {
    id: 'watch', name: 'Field Watch', blurb: 'Sapphire glass, 38 mm', price: 149, tint: ['#d3e6ee', '#86b6c8'],
    art: (<svg viewBox="0 0 64 64"><circle {...stroke} cx="32" cy="32" r="13" /><path {...stroke} d="M26 19l2-9h8l2 9M26 45l2 9h8l2-9M32 25v7l5 3" /></svg>),
  },
];

export const byId = (id: string) => PRODUCTS.find((p) => p.id === id)!;
export const money = (n: number) => `$${n.toFixed(2)}`;
