-- Merge 'ready-to-cook-flour' ("Ready to Cook & Flour") into 'rava-flour' ("Rava & Flour")

update public.products
set category_id = 'rava-flour'
where category_id = 'ready-to-cook-flour';

update public.categories
set parent_id = 'rava-flour'
where parent_id = 'ready-to-cook-flour';

delete from public.categories
where id = 'ready-to-cook-flour';
