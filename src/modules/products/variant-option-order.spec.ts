import { optionOrderFromItems, sortVariantsByOptionOrder } from './variant-option-order';

describe('variant option order', () => {
  it('keeps sizes in the order they were added', () => {
    const order = optionOrderFromItems([
      { attributes: { Size: 'S' } },
      { attributes: { Size: 'M' } },
      { attributes: { Size: 'L' } },
      { attributes: { Size: 'XL' } },
    ]);

    expect(order).toEqual([{ name: 'Size', values: ['S', 'M', 'L', 'XL'] }]);

    const sorted = sortVariantsByOptionOrder(
      [
        { id: 'xl', options: { Size: 'XL' } },
        { id: 's', options: { Size: 'S' } },
        { id: 'l', options: { Size: 'L' } },
        { id: 'm', options: { Size: 'M' } },
      ],
      order,
    );

    expect(sorted.map((variant) => variant.id)).toEqual(['s', 'm', 'l', 'xl']);
  });
});
