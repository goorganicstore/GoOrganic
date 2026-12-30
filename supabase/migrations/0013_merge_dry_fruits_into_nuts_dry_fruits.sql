-- Merge "Dry Fruits" (dry-fruits) into "Nuts & Dry Fruits" (nuts-dry-fruits)
update public.products
set category_id = 'nuts-dry-fruits'
where category_id = 'dry-fruits';

update public.categories
set parent_id = 'nuts-dry-fruits'
where parent_id = 'dry-fruits';

delete from public.categories
where id = 'dry-fruits';
