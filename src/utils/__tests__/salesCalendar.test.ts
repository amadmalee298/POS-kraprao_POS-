import { describe, expect, it } from 'vitest';
import { calendarMonth, dayBreakdown, dayOf } from '../salesCalendar';

// Bills at 12:00 UTC fall on the same calendar day in every time zone from UTC−11 to UTC+11
const menu: any = { id: 'm', name: 'กะเพราไก่', price: 60, costPrice: 21 };
const order = (id: string, day: string, qty = 1, extra: any = {}): any => ({
  id, orderNumber: id, branchId: 'b', status: 'served', paymentStatus: 'paid', paymentMethod: 'cash', createdAt: `${day}T12:00:00Z`, grandTotal: 60 * qty, vatAmount: 0,
  items: [{ id, cartItemId: id, menuItem: menu, quantity: qty, selectedAddOns: [], unitPrice: 60, totalPrice: 60 * qty }], ...extra
});
const exp = (date: string, category: string, amount: number, extra: any = {}): any => ({ id: `${date}${category}`, branchId: 'b', date, category, title: category, amount, ...extra });

describe('sales calendar', () => {
  const orders = [order('a', '2026-11-02', 2), order('b', '2026-11-02'), order('c', '2026-11-03', 4), order('x', '2026-10-31')];
  const expenses = [exp('2026-11-01', 'rent', 1800), exp('2026-11-02', 'salary', 600), exp('2026-11-05', 'raw_material', 1000), exp('2026-11-06', 'raw_material', 50)];
  const incomes: any[] = [{ id: 'i', branchId: 'b', date: '2026-11-04', category: 'store_sales', amount: 600 }, { id: 'tip', branchId: 'b', date: '2026-11-04', category: 'other', amount: 99 }];
  const m = calendarMonth('2026-11', { orders, expenses, incomes }, 'all', '2026-11-07');
  const st = (d: string) => m.days.find(x => x.date === d)?.status;

  it('takes a written date as it is, in any time zone', () => {
    expect(dayOf('2026-11-01')).toBe('2026-11-01');
  });

  it('marks each day: sold, paid a running cost but sold nothing, closed, not yet', () => {
    expect(st('2026-11-01')).toBe('missing'); // rent paid, no sales
    expect(st('2026-11-02')).toBe('sale');
    expect(st('2026-11-04')).toBe('sale');
    expect(st('2026-11-05')).toBe('closed'); // a market run is not a forgotten sale
    expect(st('2026-11-08')).toBe('future');
    expect(m.openDays).toBe(3);
    expect(m.missingDays).toBe(1);
  });

  it('costs dishes by recipe and spreads running costs over the open days', () => {
    expect(m.sales).toBe(180 + 240 + 600);
    expect(m.cogs).toBe(63 + 84 + 210);
    expect(m.expenses).toBe(2400);
    expect(m.stockBought).toBe(1050);
    const d2 = m.days.find(x => x.date === '2026-11-02')!;
    expect(d2.expenses).toBe(800);
    expect(d2.net).toBe(180 - 63 - 800);
    expect(m.net).toBe(m.sales - m.cogs - 2400);
    expect(m.days.reduce((s, d) => s + d.expenses, 0)).toBeCloseTo(2400);
  });

  it('agrees with the profit statement on VAT: sales before VAT, costs without the VAT claimed back', () => {
    const v = calendarMonth(
      '2026-11',
      { orders: [order('v', '2026-11-02', 1, { grandTotal: 107, vatAmount: 7 })], expenses: [exp('2026-11-02', 'rent', 10700, { includeVat: true, vatAmount: 700, netAmount: 10000 })] },
      'all',
      '2026-11-30',
      { vatRegistered: true }
    );
    expect(v.sales).toBe(100);
    expect(v.expenses).toBe(10000);
  });

  it('charges equipment as depreciation, not as a purchase', () => {
    const d = calendarMonth('2026-11', { orders: [order('a', '2026-11-02')], expenses: [exp('2026-01-01', 'equipment', 36500)] }, 'all', '2026-11-30', { usefulLifeYears: 1 });
    expect(d.expenseGroups.find(g => g.category === 'depreciation')?.amount).toBeCloseTo(3000, 0);
    expect(d.equipmentBought).toBe(0);
  });

  it('uses the ingredient purchases as cost in a month whose bills carry none', () => {
    const h = calendarMonth('2026-11', { orders: [], expenses: [exp('2026-11-03', 'raw_material', 15000)], incomes: [{ id: 'i', date: '2026-11-04', category: 'store_sales', amount: 30000 } as any] }, 'all', '2026-11-30');
    expect(h.cogsFromPurchases).toBe(true);
    expect(h.cogs).toBe(15000);
    expect(h.days.find(x => x.date === '2026-11-04')!.cogs).toBe(15000);
  });

  it('counts an order without a branch only when every branch is shown', () => {
    const o = [order('n', '2026-11-02', 1, { branchId: undefined })];
    expect(calendarMonth('2026-11', { orders: o, expenses: [] }, 'b', '2026-11-30').sales).toBe(0);
    expect(calendarMonth('2026-11', { orders: o, expenses: [] }, 'all', '2026-11-30').sales).toBe(60);
  });

  it('breaks a day down by hour (this device clock) and dish', () => {
    const b = dayBreakdown(orders, '2026-11-02', 'all');
    expect(b.hours).toEqual([{ hour: new Date('2026-11-02T12:00:00Z').getHours(), bills: 2, sales: 180 }]);
    expect(b.dishes[0]).toMatchObject({ name: 'กะเพราไก่', qty: 3, sales: 180 });
  });
});
