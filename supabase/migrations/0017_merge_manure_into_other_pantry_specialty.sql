-- Merge "Manure & Gardening" (manure-gardening) into "Other Pantry & Specialty" (other-pantry-specialty)
update public.products
set category_id = 'other-pantry-specialty'
where category_id = 'manure-gardening';

update public.categories
set parent_id = 'other-pantry-specialty'
where parent_id = 'manure-gardening';

delete from public.categories
where id = 'manure-gardening';
