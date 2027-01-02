/** Shop's public CSS switches navigation at `lg` = 976px. Product columns
 * switch earlier, at `md` = 768px; navigation and content are independent. */
export const STOREFRONT_NAV_FROM = 976;

/**
 * The product pages' buy column, beside the gallery from `md`.
 *
 * It was a fixed `29em` from `md` (768px), which at 768px left the gallery the
 * 190px the row had over — a thumbnail, on the page's one job of showing the
 * thing. So below `xl` (1280px) the column is a share of the row and the
 * gallery keeps the rest; from `xl` the row is wide enough for the column's
 * reading measure and the gallery. A class string, not a number: Tailwind only
 * generates classes it can read literally, and `lib/` is in its `@source`.
 */
export const PRODUCT_BUY_COLUMN_WIDTH = 'md:w-[42%] xl:w-[29em]';
