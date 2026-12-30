-- Rename category "Millet & Grain Products" (millet-grain-products) to "Flakes"
update public.categories
set name = 'Flakes'
where id = 'millet-grain-products';
