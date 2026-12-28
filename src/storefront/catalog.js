// Product & Category Data Catalog for GoOrganic
// Hydrated live from /api/catalog (Supabase database).
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];

let products = [];
let categories = [];

function setCatalogData(nextCategories, nextProducts) {
  products = Array.isArray(nextProducts)
    ? nextProducts.map(p => ({
        id: p.id,
        name: p.name,
        category: p.categoryName || p.category || p.categoryId || '',
        price: Number(p.price) || 0,
        unit: p.unit || '',
        tag: p.tag || '',
        img: p.img || '',
        desc: p.desc || ''
      }))
    : [];

  if (Array.isArray(nextCategories) && nextCategories.length) {
    const topCategories = nextCategories.filter(c => !c.parentId);
    const list = topCategories.length ? topCategories : nextCategories;
    categories = list.map(c => [c.name, c.desc || '', c.img || '']);
  } else {
    const seen = new Map();
    for (const p of products) {
      if (p.category && !seen.has(p.category)) {
        seen.set(p.category, [p.category, '', p.img || '']);
      }
    }
    categories = Array.from(seen.values());
  }
}
