import type { PickRequest } from '../../electron/extensions/domain/workbench-ui';

/** Keep original indices so equal labels and hidden selections round-trip. */
export function filterChoices(request: PickRequest, filter: string) {
  const tokens = filter.trim().toLowerCase().split(/\s+/);
  const rows: number[] = [];
  const selectable: number[] = [];
  let heading = -1;
  request.items.forEach((item, index) => {
    if (item.separator) { heading = index; return; }
    const search = [item.label, request.description && item.description, request.detail && item.detail]
      .filter(Boolean).join(' ').toLowerCase();
    if (!item.alwaysShow && !tokens.every(token => search.includes(token))) return;
    if (heading >= 0) { rows.push(heading); heading = -1; }
    rows.push(index);
    selectable.push(index);
  });
  return { rows, selectable };
}
