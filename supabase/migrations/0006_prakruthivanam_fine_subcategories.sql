-- Refine Prakruthivanam into 6 clear culinary subcategories inside Supabase.
-- Millets & Malt (3), Pickles (7), Pulses & Grams (3),
-- Natural Powders (2), Oils, Honey & Sweeteners (3), Rice & Kitchen Staples (4).

insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values
  ('prakruthivanam-millets-malt', 'Millets & Malt', 'Prakruthivanam kodo millets, korra grains, and sprouted ragi malt powder.', 'assets/images/placeholders/millets.svg', '#36A968', 1, true, 'prakruthivanam'),
  ('prakruthivanam-pickles', 'Pickles', 'Traditional Prakruthivanam mango, amla, gongura, chilli, ginger, lemon, and tamarind pickles.', 'assets/images/placeholders/pickles-condiments.svg', '#E88A3C', 2, true, 'prakruthivanam'),
  ('prakruthivanam-pulses-grams', 'Pulses & Grams', 'Dehusked and stone-crushed Prakruthivanam black gram and red gram.', 'assets/images/placeholders/pulses-legumes.svg', '#0B63B2', 3, true, 'prakruthivanam'),
  ('prakruthivanam-powders', 'Natural Powders', 'Sun-dried Prakruthivanam mango powder and dry dates powder.', 'assets/images/placeholders/spices-seasonings.svg', '#D95D24', 4, true, 'prakruthivanam'),
  ('prakruthivanam-oils-sweeteners', 'Oils, Honey & Sweeteners', 'Prakruthivanam cold-pressed groundnut oil, raw honey, and unrefined khandsari sugar.', 'assets/images/placeholders/oils.svg', '#E88A3C', 5, true, 'prakruthivanam'),
  ('prakruthivanam-pantry-staples', 'Rice & Kitchen Staples', 'Prakruthivanam fine rice, whole tamarind, groundnuts, and dry coconut.', 'assets/images/placeholders/rice.svg', '#089048', 6, true, 'prakruthivanam')
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

update public.products
set category_id = 'prakruthivanam-pulses-grams'
where id in ('go-0314', 'go-0315', 'go-0316');

update public.products
set category_id = 'prakruthivanam-powders'
where id in ('go-0312', 'go-0313');

update public.products
set category_id = 'prakruthivanam-oils-sweeteners'
where id in ('go-0321', 'go-0322', 'go-0323');

update public.products
set category_id = 'prakruthivanam-pantry-staples'
where id in ('go-0317', 'go-0318', 'go-0319', 'go-0320');

notify pgrst, 'reload schema';
