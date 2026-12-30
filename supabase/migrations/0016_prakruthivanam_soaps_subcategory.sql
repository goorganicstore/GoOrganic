-- Ensure Prakruthivanam has a dedicated "Soaps" subcategory
insert into public.categories (
  id, name, description, image_url, accent_color, sort_order, is_active, parent_id
) values (
  'prakruthivanam-soaps',
  'Soaps',
  'Prakruthivanam natural bath and herbal soaps.',
  'assets/images/placeholders/personal-home-care.svg',
  '#36A968',
  11,
  true,
  'prakruthivanam'
)
on conflict (id) do update
  set name = excluded.name,
      description = excluded.description,
      parent_id = 'prakruthivanam',
      is_active = true;
