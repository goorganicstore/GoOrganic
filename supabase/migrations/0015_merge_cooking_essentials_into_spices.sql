-- Merge "Cooking Essentials" (cooking-essentials) into "Spices & Seasonings" (spices-seasonings)
update public.products
set category_id = 'spices-seasonings'
where category_id = 'cooking-essentials';

update public.categories
set parent_id = 'spices-seasonings'
where parent_id = 'cooking-essentials';

delete from public.categories
where id = 'cooking-essentials';
