/** A summary table's cells: tight, so five columns fit a phone's panel. */
export const CELL = "px-1.5 text-[13px] first:pl-0 last:pr-0"

/** Below 160rem a list shows ten rows; it still holds the rest. */
export const TEN_ROWS =
  "max-[160rem]:[&_tbody_tr:nth-child(n+11)]:hidden max-[160rem]:[&_li:nth-child(n+11)]:hidden"

/**
 * A list inside its panel. From 160rem the page fills the screen, so a list
 * shows what its panel's height fits and scrolls to the rest under a header
 * that stays.
 */
export const LIST =
  "min-w-0 overflow-x-auto rounded-none border-0 min-[160rem]:min-h-0 min-[160rem]:flex-1 min-[160rem]:overflow-y-auto min-[160rem]:[scrollbar-color:var(--border-strong)_transparent] min-[160rem]:[scrollbar-width:thin] min-[160rem]:[&_[data-slot=table-container]]:overflow-visible min-[160rem]:[&_thead_th]:sticky min-[160rem]:[&_thead_th]:top-0 min-[160rem]:[&_thead_th]:z-[3]"
