export function toggleAllSavedServiceIds(selectedIds: string[], availableIds: string[]) {
  const available = [...new Set(availableIds)];
  if (available.length === 0) return selectedIds;

  const availableSet = new Set(available);
  const allSelected = available.every((id) => selectedIds.includes(id));

  return allSelected
    ? selectedIds.filter((id) => !availableSet.has(id))
    : [...new Set([...selectedIds, ...available])];
}
