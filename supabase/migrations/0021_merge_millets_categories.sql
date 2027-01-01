-- Merge 'millets-other-grains' ("Millets & Other Grains") into 'millets' ("Millets")

update public.products
set category_id = 'millets'
where category_id = 'millets-other-grains';

update public.categories
set parent_id = 'millets'
where parent_id = 'millets-other-grains';

delete from public.categories
where id = 'millets-other-grains';
