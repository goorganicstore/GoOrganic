-- Merge "Ready to Eat" (ready-to-eat) into "Flakes" (millet-grain-products)
update public.products
set category_id = 'millet-grain-products'
where category_id = 'ready-to-eat';

update public.categories
set parent_id = 'millet-grain-products'
where parent_id = 'ready-to-eat';

delete from public.categories
where id = 'ready-to-eat';
