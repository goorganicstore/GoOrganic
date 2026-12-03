export const SITE_CONFIG_STORAGE_KEY = 'goorganic-site-config';

export const THEME_PRESETS = {
  classic: {
    label: 'GoOrganic Classic',
    colors: {
      forest: '#173f2b',
      deep: '#102f20',
      leaf: '#6c8c53',
      sage: '#dce5d3',
      cream: '#f7f5ed',
      paper: '#fcfbf7',
      ink: '#1c2c22',
      muted: '#788076',
      line: '#e5e7df',
      gold: '#c89b4b'
    }
  },
  terracotta: {
    label: 'Earthy Terracotta',
    colors: {
      forest: '#3c2a21',
      deep: '#241812',
      leaf: '#a35d3a',
      sage: '#eedcc9',
      cream: '#fbf6f0',
      paper: '#fffcf8',
      ink: '#2b1e16',
      muted: '#7b6b61',
      line: '#eadfd5',
      gold: '#d48c46'
    }
  },
  botanical: {
    label: 'Deep Botanical',
    colors: {
      forest: '#0f2e26',
      deep: '#081d18',
      leaf: '#3e7b66',
      sage: '#d2e6de',
      cream: '#f2f7f5',
      paper: '#f9fcfb',
      ink: '#122620',
      muted: '#617a71',
      line: '#dbe7e2',
      gold: '#b8944a'
    }
  },
  saffron: {
    label: 'Warm Saffron & Olive',
    colors: {
      forest: '#2c3a1e',
      deep: '#1b2411',
      leaf: '#7e8f3c',
      sage: '#e5ebd0',
      cream: '#faf8ef',
      paper: '#fdfcf6',
      ink: '#212618',
      muted: '#6f7561',
      line: '#e4e6d8',
      gold: '#d99326'
    }
  }
};

export const FONT_OPTIONS = {
  display: [
    'Playfair Display',
    'Cormorant Garamond',
    'Lora',
    'Fraunces',
    'Inter',
    'DM Sans'
  ],
  body: [
    'DM Sans',
    'Inter',
    'Plus Jakarta Sans',
    'Work Sans',
    'Lora'
  ]
};

export const DEFAULT_SITE_CONFIG = {
  theme: {
    colors: { ...THEME_PRESETS.classic.colors },
    displayFont: 'Playfair Display',
    bodyFont: 'DM Sans',
    baseFontSizePx: 15,
    borderRadiusPx: 16
  },
  brand: {
    name: 'goorganic',
    tagline: 'Goodness, grown naturally',
    indexTitle: 'GoOrganic — Goodness, grown naturally',
    homeTitle: 'GoOrganic — Shop Organic & Traditional',
    footerSubtitle: 'STORE'
  },
  header: {
    ctaText: 'Login',
    navLinks: [
      { label: 'Home', href: '#home', visible: true },
      { label: 'About', href: '#about', visible: true },
      { label: 'Collections', href: '#categories', visible: true },
      { label: 'Why Us', href: '#whyGoOrganic', visible: true },
      { label: 'Journal', href: '#journal', visible: true },
      { label: 'Contact', href: '#contact', visible: true }
    ]
  },
  campaign: {
    enabled: false,
    eyebrow: 'SEASONAL HARVEST',
    title: 'A season of good things.',
    text: 'Freshly milled karuppu kavuni, wild forest honey & wood-pressed oils — free delivery above ₹500.',
    ctaText: 'Explore the offer ↗'
  },
  landingHero: {
    visible: true,
    slides: [
      {
        badge: 'FRESH HARVEST',
        headline: 'Ancient Tamil Grains,\nStone-Ground Fresh',
        subheadline: 'From heirloom Karuppu Kavuni and bamboo rice to wholesome millet sevai—pure nourishment for every meal.',
        ctaText: 'Shop Grains & Staples',
        secondaryText: 'Our Milling Story →',
        secondaryHref: '#about',
        bgImage: 'assets/images/slide-1-grains.png?v=3'
      },
      {
        badge: 'RAW & UNFILTERED',
        headline: 'Pure Sweetness\nStraight from Hive & Palm',
        subheadline: 'Raw forest honey, traditional karupatti palm jaggery, and pana kalkandu crystals—zero chemicals, pure earth-born energy.',
        ctaText: 'Explore Honey & Sweeteners',
        secondaryText: 'Browse Sweeteners →',
        secondaryHref: '#categories',
        bgImage: 'assets/images/slide-2-honey.png?v=3'
      },
      {
        badge: 'WOOD PRESSED',
        headline: 'Wood-Pressed Purity &\nFarm-Fresh A2 Goodness',
        subheadline: 'Virgin coconut oil, wood-pressed cooking oils, homemade A2 ghee, and aromatic home-ground spices.',
        ctaText: 'Shop Oils & A2 Dairy',
        secondaryText: 'Cold-Press Method →',
        secondaryHref: '#whyGoOrganic',
        bgImage: 'assets/images/slide-3-oils.png?v=3'
      },
      {
        badge: 'ARTISAN PICKS',
        headline: 'Sun-Cured Vathal,\nClay Craft & Herbal Care',
        subheadline: 'Crispy traditional vathal and appalams alongside handmade terracotta pottery and Prakruthivanam botanical soaps.',
        ctaText: 'Browse Artisan Picks',
        secondaryText: 'View Collections →',
        secondaryHref: '#categories',
        bgImage: 'assets/images/slide-4-papads.png?v=4'
      }
    ]
  },
  about: {
    visible: true,
    eyebrow: 'A RETURN TO WHAT MATTERS',
    title: 'What we do to nature is, eventually, what we do to our generation.',
    paragraph1: 'We know that the air, water and earth around us face challenges. Food is one choice we can make more consciously. At Go Organic Store, Anna Nagar, we bring together foods grown and processed through traditional methods, with care for people and the planet.',
    paragraph2: 'We carefully choose farmers who value environment-friendly practices — from nurturing the soil to hand-picking the harvest. We believe age-old knowledge and responsible agriculture belong in everyday life.',
    ctaText: 'Discover our collections',
    signature: 'Goodness, grown naturally.'
  },
  categoriesSection: {
    visible: true,
    eyebrow: 'CURATED COLLECTIONS',
    title: 'Browse by category'
  },
  whySection: {
    visible: true,
    eyebrow: 'THE GOORGANIC PROMISE',
    title: 'Why families trust GoOrganic',
    bgImage: 'assets/images/why-choose-bg.jpg?v=2',
    cards: [
      { title: '100% Natural & Chemical-Free', desc: 'Zero synthetic preservatives, artificial colours, or refined additives.' },
      { title: 'Traditional Processing', desc: 'Cold-pressed wooden chekku oils, stone-milled flours, and sun-cured staples.' },
      { title: 'Direct Farmer Partnerships', desc: 'Sourced directly from trusted organic growers across Tamil Nadu.' },
      { title: 'Small-Batch Freshness', desc: 'Prepared and packed in small batches to preserve natural aroma and nutrition.' }
    ]
  },
  featuredSection: {
    visible: true,
    eyebrow: 'STORE FAVOURITES',
    title: 'Handpicked pantry essentials',
    ctaText: 'Login to view all products'
  },
  glanceSection: {
    visible: true,
    eyebrow: 'BY THE NUMBERS',
    title: 'GoOrganic at a glance',
    stats: [
      { value: '13+', label: 'Traditional Categories' },
      { value: '100%', label: 'Natural & Unrefined' },
      { value: '50+', label: 'Partner Farm Families' },
      { value: '10K+', label: 'Happy Chennai Homes' }
    ]
  },
  journalSection: {
    visible: true,
    eyebrow: 'STORIES & INSIGHTS',
    title: 'From our organic journal'
  },
  testimonialsSection: {
    visible: true,
    eyebrow: 'COMMUNITY VOICES',
    title: 'Loved by conscious kitchens'
  },
  faqSection: {
    visible: true,
    eyebrow: 'QUESTIONS & ANSWERS',
    title: 'Frequently asked questions'
  },
  storefront: {
    searchPlaceholder: 'Search grains, honey, spices, oils...',
    heroSlides: [
      {
        bgImage: 'assets/images/hero-slide-1.jpg',
        title: 'Fresh Harvest, Traditional Goodness',
        subtitle: 'Chemical-free grains, cold-pressed oils & raw honey delivered across Chennai.'
      },
      {
        bgImage: 'assets/images/hero-slide-2.jpg',
        title: 'Pure Wood-Pressed Oils & Spices',
        subtitle: 'Authentic chekku oils and aromatic single-origin masalas.'
      },
      {
        bgImage: 'assets/images/hero-slide-3.jpg',
        title: 'Handcrafted Clay & Herbal Care',
        subtitle: 'Artisan terracotta vessels and botanical cold-process soaps.'
      }
    ],
    sections: {
      categoriesVisible: true,
      categoriesTitle: 'Shop by Category',
      featuredVisible: true,
      featuredTitle: 'Featured Picks',
      bestsellersVisible: true,
      bestsellersTitle: 'Customer Bestsellers',
      collectionsVisible: true,
      collectionsTitle: 'Curated Collections',
      journalVisible: true,
      journalTitle: 'From Our Journal'
    }
  },
  footer: {
    newsletterTitle: 'Subscribe to our Newsletter:',
    newsletterSubtitle: 'Get the latest updates, seasonal harvest arrivals & traditional food insights.',
    newsletterPlaceholder: 'Type your mail address...',
    newsletterButton: 'Subscribe',
    aboutDesc: 'We work with a passion for preserving traditional agricultural wisdom, chemical-free native foods, and building healthy connections between conscious farmers and families.',
    storeTitle: 'Go Organic Store — Anna Nagar',
    addressHtml: 'No. GA/580, School Road,<br>Anna Nagar West Extension,<br>Opp. SBOA School, Chennai – 600101',
    phonePrimary: '+91 91760 28198',
    phoneSecondary: '044 615 0609',
    email: 'goorganic101@gmail.com',
    copyright: '© 2026 GoOrganic Store. All rights reserved.'
  },
  customCss: ''
};

export function mergeSiteConfig(base, override) {
  if (!override || typeof override !== 'object') return structuredClone(base);
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [key, val] of Object.entries(override)) {
    if (val === undefined) continue;
    if (
      val &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      base &&
      typeof base[key] === 'object' &&
      !Array.isArray(base[key])
    ) {
      out[key] = mergeSiteConfig(base[key], val);
    } else {
      out[key] = structuredClone(val);
    }
  }
  return out;
}

export function readCachedSiteConfig() {
  try {
    const raw = localStorage.getItem(SITE_CONFIG_STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SITE_CONFIG);
    return mergeSiteConfig(DEFAULT_SITE_CONFIG, JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_SITE_CONFIG);
  }
}

export function writeCachedSiteConfig(config) {
  localStorage.setItem(SITE_CONFIG_STORAGE_KEY, JSON.stringify(config));
}

export async function fetchSiteConfig() {
  const cached = readCachedSiteConfig();
  try {
    const res = await fetch('/api/site-config', { cache: 'no-store' });
    if (!res.ok) return cached;
    const data = await res.json();
    if (data && data.config) {
      const merged = mergeSiteConfig(DEFAULT_SITE_CONFIG, data.config);
      writeCachedSiteConfig(merged);
      return merged;
    }
    return cached;
  } catch {
    return cached;
  }
}

export async function saveSiteConfig(config) {
  const merged = mergeSiteConfig(DEFAULT_SITE_CONFIG, config);
  writeCachedSiteConfig(merged);
  try {
    const res = await fetch('/api/site-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: merged })
    });
    return { ok: res.ok, config: merged };
  } catch {
    return { ok: false, config: merged };
  }
}

export async function resetSiteConfig() {
  localStorage.removeItem(SITE_CONFIG_STORAGE_KEY);
  try {
    await fetch('/api/site-config', { method: 'DELETE' });
  } catch {
    // Ignore when static
  }
  return structuredClone(DEFAULT_SITE_CONFIG);
}
