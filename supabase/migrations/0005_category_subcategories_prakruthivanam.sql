-- ============================================================================
-- GoOrganic — Category Subcategories & Prakruthivanam Collection
-- Migration: 0005_category_subcategories_prakruthivanam.sql
--
-- Run this in Supabase Dashboard -> SQL Editor.
-- Safe & idempotent: adds parent_id hierarchy to public.categories, creates
-- Prakruthivanam + its subcategories, and links existing Prakruthivanam SKUs.
-- ============================================================================

alter table public.categories
  add column if not exists parent_id text references public.categories(id) on update cascade on delete set null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'categories_no_self_parent'
      and conrelid = 'public.categories'::regclass
  ) then
    alter table public.categories
      add constraint categories_no_self_parent
      check (parent_id is null or parent_id <> id);
  end if;
end;
$$;

create index if not exists idx_categories_parent_id on public.categories(parent_id);

-- 1. Parent category: Prakruthivanam
insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values (
  'prakruthivanam',
  'Prakruthivanam',
  'Curated Prakruthivanam millets, malt mixes, traditional pickles, and native pantry staples.',
  'assets/images/placeholders/branded-pantry-products.svg',
  '#089048',
  34,
  true,
  null
)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

-- 2. Subcategories inside Prakruthivanam
insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values
  (
    'prakruthivanam-millets-malt',
    'Millets & Malt',
    'Prakruthivanam kodo millets, korra grains, and sprouted ragi malt powder.',
    'assets/images/placeholders/millets.svg',
    '#36A968',
    1,
    true,
    'prakruthivanam'
  ),
  (
    'prakruthivanam-pickles',
    'Pickles',
    'Traditional Prakruthivanam mango, amla, gongura, chilli, ginger, lemon, and tamarind pickles.',
    'assets/images/placeholders/pickles-condiments.svg',
    '#E88A3C',
    2,
    true,
    'prakruthivanam'
  ),
  (
    'prakruthivanam-pantry-staples',
    'Pantry Staples',
    'Prakruthivanam powders, stone-crushed pulses, rice, tamarind, honey, sugar, and groundnut oil.',
    'assets/images/placeholders/branded-pantry-products.svg',
    '#089048',
    3,
    true,
    'prakruthivanam'
  )
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

-- 3. Move the 22 existing Prakruthivanam products into their respective subcategories
update public.products
set category_id = 'prakruthivanam-millets-malt'
where id in ('go-0035', 'go-0036', 'go-0037');

update public.products
set category_id = 'prakruthivanam-pickles'
where id in ('go-0170', 'go-0171', 'go-0172', 'go-0173', 'go-0174', 'go-0175', 'go-0176');

update public.products
set category_id = 'prakruthivanam-pantry-staples'
where id in (
  'go-0312', 'go-0313', 'go-0314', 'go-0315', 'go-0316', 'go-0317',
  'go-0318', 'go-0319', 'go-0320', 'go-0321', 'go-0322', 'go-0323'
);

-- Refresh PostgREST schema cache so API routes immediately see parent_id
notify pgrst, 'reload schema';

-- Verification output
select
  c.id,
  c.name,
  c.parent_id,
  count(p.id) as product_count
from public.categories c
left join public.products p on p.category_id = c.id
where c.id = 'prakruthivanam' or c.parent_id = 'prakruthivanam'
group by c.id, c.name, c.parent_id, c.sort_order
order by c.parent_id nulls first, c.sort_order asc, c.name asc;
