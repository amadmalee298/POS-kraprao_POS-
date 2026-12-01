import { describe, expect, it } from 'vitest';
import { calendarMonth, dayBreakdown } from '../salesCalendar';

const menu: any = { id: 'm', name: 'กะเพราไก่', price: 60, costPrice: 21 };
const order = (id: string, at: string, qty = 1): any => ({
  id, orderNumber: id, branchId: 'b', status: 'served', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: at, grandTotal: 60 * qty,
  items: [{ id, cartItemId: id, menuItem: menu, quantity: qty, selectedAddOns: [], unitPrice: 60, totalPrice: 60 * qty }]
});
const exp = (date: string, category: string, amount: number): any => ({ id: `${date}${category}`, branchId: 'b', date, category, title: category, amount });

describe('sales calendar', () => {
  const orders = [order('a', '2026-11-02T04:00:00Z', 2), order('b', '2026-11-02T05:30:00Z'), order('c', '2026-11-03T05:00:00Z', 4), order('x', '2026-10-31T05:00:00Z')];
  const expenses = [exp('2026-11-01', 'rent', 1800), exp('2026-11-02', 'salary', 600), exp('2026-11-05', 'raw_material', 1000), exp('2026-11-03', 'equipment', 500)];
  const incomes: any[] = [{ id: 'i', branchId: 'b', date: '2026-11-04', category: 'store_sales', amount: 600 }, { id: 'tip', branchId: 'b', date: '2026-11-04', category: 'other', amount: 99 }];
  const m = calendarMonth('2026-11', { orders, expenses, incomes }, 'all', '2026-11-06');

  it('marks each day: sold, bought but no sales, closed, not yet', () => {
    const st = (d: string) => m.days.find(x => x.date === d)?.status;
    expect(st('2026-11-01')).toBe('missing');
    expect(st('2026-11-02')).toBe('sale');
    expect(st('2026-11-04')).toBe('sale');
    expect(st('2026-11-05')).toBe('missing');
    expect(st('2026-11-06')).toBe('closed');
    expect(st('2026-11-07')).toBe('future');
    expect(m.openDays).toBe(3);
    expect(m.missingDays).toBe(2);
  });

  it('costs dishes by recipe, spreads running costs over open days and leaves stock and equipment out', () => {
    expect(m.sales).toBe(180 + 240 + 600);
    expect(m.cogs).toBe(round(63 + 84 + 600 * 0.35));
    expect(m.expenses).toBe(2400);
    expect(m.stockBought).toBe(1000);
    expect(m.equipmentBought).toBe(500);
    const d2 = m.days.find(x => x.date === '2026-11-02')!;
    expect(d2.expenses).toBe(800);
    expect(d2.net).toBe(180 - 63 - 800);
    expect(m.net).toBe(round(m.sales - m.cogs - 2400));
    expect(m.days.reduce((s, d) => s + d.expenses, 0)).toBeCloseTo(2400);
    expect(m.days.find(x => x.date === '2026-11-04')!.manualSales).toBe(600);
  });

  it('breaks a day down by Thai hour and dish', () => {
    const b = dayBreakdown(orders, '2026-11-02', 'all');
    expect(b.hours).toEqual([{ hour: 11, bills: 1, sales: 120 }, { hour: 12, bills: 1, sales: 60 }]);
    expect(b.dishes[0]).toMatchObject({ name: 'กะเพราไก่', qty: 3, sales: 180 });
  });
});

function round(n: number) {
  return Math.round(n * 100) / 100;
}
