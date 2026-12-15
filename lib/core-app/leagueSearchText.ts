// Search words can span the name, provider and sport in any order.
export function searchText(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}
