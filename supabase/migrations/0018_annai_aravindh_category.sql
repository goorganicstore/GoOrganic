-- Create dedicated "Annai Aravindh" category and label/move Annai Aravindh Herbals products
insert into public.categories (
  id, name, description, image_url, accent_color, sort_order, is_active, parent_id
) values (
  'annai-aravindh',
  'Annai Aravindh',
  'Annai Aravindh Herbals pure single-herb powders and traditional Siddha/Ayurvedic botanicals.',
  'assets/images/placeholders/traditional-herbs.svg',
  '#1f6f43',
  35,
  true,
  null
)
on conflict (id) do update
  set name = excluded.name,
      description = excluded.description,
      is_active = true;

update public.products
set category_id = 'annai-aravindh',
    tag = 'annaiaravindh'
where id in (
  'go-0084', 'go-0092', 'go-0259',
  'go-0409', 'go-0411', 'go-0412', 'go-0413', 'go-0414', 'go-0415', 'go-0416',
  'go-0417', 'go-0418', 'go-0419', 'go-0420', 'go-0422', 'go-0423', 'go-0424',
  'go-0425', 'go-0426', 'go-0427', 'go-0430', 'go-0431', 'go-0432'
);
