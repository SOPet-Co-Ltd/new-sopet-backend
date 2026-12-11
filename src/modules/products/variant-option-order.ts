export type VariantOptionOrder = { name: string; values: string[] }[];

type OptionSource = {
  attributes?: Record<string, unknown> | null;
  options?: Record<string, unknown> | null;
};

/** First-seen group and value order from the variant rows the vendor saved. */
export function optionOrderFromItems(items: OptionSource[]): VariantOptionOrder {
  const groups: VariantOptionOrder = [];
  const indexByName = new Map<string, number>();

  for (const item of items) {
    const options = item.attributes ?? item.options ?? {};
    for (const [name, raw] of Object.entries(options)) {
      if (name === 'name' || raw == null) continue;
      if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') continue;
      const value = String(raw).trim();
      if (!value) continue;

      let index = indexByName.get(name);
      if (index === undefined) {
        index = groups.length;
        indexByName.set(name, index);
        groups.push({ name, values: [] });
      }
      if (!groups[index].values.includes(value)) {
        groups[index].values.push(value);
      }
    }
  }

  return groups;
}

export function readVariantOptionOrder(metadata: unknown): VariantOptionOrder | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = (metadata as { variantOptionOrder?: unknown }).variantOptionOrder;
  if (!Array.isArray(raw)) return null;

  const groups: VariantOptionOrder = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const name = (entry as { name?: unknown }).name;
    const values = (entry as { values?: unknown }).values;
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(values)) continue;
    const cleaned = values.filter(
      (value): value is string => typeof value === 'string' && value.trim() !== '',
    );
    if (cleaned.length === 0) continue;
    groups.push({ name: name.trim(), values: cleaned.map((value) => value.trim()) });
  }

  return groups.length > 0 ? groups : null;
}

export function sortVariantsByOptionOrder<
  T extends { id?: string; createdAt?: Date | null; options?: Record<string, string> | null },
>(variants: T[], order: VariantOptionOrder | null): T[] {
  const rank = new Map<string, number>();
  order?.forEach((group, groupIndex) => {
    group.values.forEach((value, valueIndex) => {
      rank.set(`${group.name}:${value}`, groupIndex * 1000 + valueIndex);
    });
  });

  const score = (variant: T) => {
    const options = variant.options ?? {};
    let total = 0;
    let seen = 0;
    for (const [name, value] of Object.entries(options)) {
      if (name === 'name') continue;
      const valueRank = rank.get(`${name}:${value}`);
      if (valueRank == null) continue;
      total += valueRank;
      seen += 1;
    }
    return seen > 0 ? total : Number.MAX_SAFE_INTEGER;
  };

  return [...variants].sort((left, right) => {
    const byOption = score(left) - score(right);
    if (byOption !== 0) return byOption;
    const byCreated = (left.createdAt?.getTime() ?? 0) - (right.createdAt?.getTime() ?? 0);
    if (byCreated !== 0) return byCreated;
    return (left.id ?? '').localeCompare(right.id ?? '');
  });
}
