-- Granular subcategories for Prakruthivanam in Supabase (no "staples" naming).
-- Breaks all 22 items into 10 specific subcategories:
-- Millets (2), Sprouted Malt (1), Pickles (7), Pulses & Grams (3), Rice (1),
-- Natural Powders (2), Cold-Pressed Oils (1), Honey & Sweeteners (2),
-- Nuts & Dry Coconut (2), Tamarind (1).

update public.categories
set
  description = 'Curated Prakruthivanam millets, sprouted malt, pickles, pulses, rice, natural powders, oils, honey, sweeteners, nuts, and tamarind.'
where id = 'prakruthivanam';

insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values
  ('prakruthivanam-millets', 'Millets', 'Traditional Prakruthivanam kodo millets and korra grains.', 'assets/images/placeholders/millets.svg', '#36A968', 1, true, 'prakruthivanam'),
  ('prakruthivanam-sprouted-malt', 'Sprouted Malt', 'Nutrient-rich sprouted ragi malt mix.', 'assets/images/placeholders/rava-flour.svg', '#089048', 2, true, 'prakruthivanam'),
  ('prakruthivanam-pickles', 'Pickles', 'Traditional Prakruthivanam mango, amla, gongura, chilli, ginger, lemon, and tamarind pickles.', 'assets/images/placeholders/pickles-condiments.svg', '#E88A3C', 3, true, 'prakruthivanam'),
  ('prakruthivanam-pulses-grams', 'Pulses & Grams', 'Dehusked and stone-crushed Prakruthivanam black gram and red gram.', 'assets/images/placeholders/pulses-legumes.svg', '#0B63B2', 4, true, 'prakruthivanam'),
  ('prakruthivanam-rice', 'Rice', 'Prakruthivanam traditional fine rice.', 'assets/images/placeholders/rice.svg', '#089048', 5, true, 'prakruthivanam'),
  ('prakruthivanam-natural-powders', 'Natural Powders', 'Sun-dried Prakruthivanam mango powder and dry dates powder.', 'assets/images/placeholders/spices-seasonings.svg', '#D95D24', 6, true, 'prakruthivanam'),
  ('prakruthivanam-oils', 'Cold-Pressed Oils', 'Pure Prakruthivanam cold-pressed groundnut oil.', 'assets/images/placeholders/oils.svg', '#E88A3C', 7, true, 'prakruthivanam'),
  ('prakruthivanam-honey-sweeteners', 'Honey & Sweeteners', 'Prakruthivanam raw forest honey and unrefined khandsari sugar.', 'assets/images/placeholders/sweeteners.svg', '#D95D24', 8, true, 'prakruthivanam'),
  ('prakruthivanam-nuts-coconut', 'Nuts & Dry Coconut', 'Prakruthivanam farm groundnuts and whole dry coconut.', 'assets/images/placeholders/nuts-dry-fruits.svg', '#36A968', 9, true, 'prakruthivanam'),
  ('prakruthivanam-tamarind', 'Tamarind', 'Sun-cured Prakruthivanam whole tamarind.', 'assets/images/placeholders/cooking-essentials.svg', '#075C35', 10, true, 'prakruthivanam')
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

update public.products set category_id = 'prakruthivanam-millets' where id in ('go-0035', 'go-0036');
update public.products set category_id = 'prakruthivanam-sprouted-malt' where id in ('go-0037');
update public.products set category_id = 'prakruthivanam-pickles' where id in ('go-0170', 'go-0171', 'go-0172', 'go-0173', 'go-0174', 'go-0175', 'go-0176');
update public.products set category_id = 'prakruthivanam-pulses-grams' where id in ('go-0314', 'go-0315', 'go-0316');
update public.products set category_id = 'prakruthivanam-rice' where id in ('go-0317');
update public.products set category_id = 'prakruthivanam-natural-powders' where id in ('go-0312', 'go-0313');
update public.products set category_id = 'prakruthivanam-oils' where id in ('go-0323');
update public.products set category_id = 'prakruthivanam-honey-sweeteners' where id in ('go-0321', 'go-0322');
update public.products set category_id = 'prakruthivanam-nuts-coconut' where id in ('go-0319', 'go-0320');
update public.products set category_id = 'prakruthivanam-tamarind' where id in ('go-0318');

delete from public.categories
where id in ('prakruthivanam-millets-malt', 'prakruthivanam-powders', 'prakruthivanam-oils-sweeteners', 'prakruthivanam-pantry-staples');

notify pgrst, 'reload schema';
