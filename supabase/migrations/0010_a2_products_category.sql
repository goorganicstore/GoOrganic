-- Dedicated top-level category for all indigenous A2 dairy products.
-- Moves go-0301, go-0303, go-0304, go-0305, go-0306, go-0307 into 'a2-products'.

insert into public.categories (id, name, description, image_url, accent_color, sort_order, is_active, parent_id)
values
  ('a2-products', 'A2 Products', 'Farm-fresh indigenous A2 cow milk, cultured curd, bilona ghee, and pure A2 butter.', 'assets/images/placeholders/chilled-fresh-products.svg', '#E88A3C', 35, true, null)
on conflict (id) do update set
  name = excluded.name,
  description = excluded.description,
  image_url = excluded.image_url,
  accent_color = excluded.accent_color,
  sort_order = excluded.sort_order,
  is_active = excluded.is_active,
  parent_id = excluded.parent_id;

update public.products
set category_id = 'a2-products'
where id in ('go-0301', 'go-0303', 'go-0304', 'go-0305', 'go-0306', 'go-0307');

notify pgrst, 'reload schema';
