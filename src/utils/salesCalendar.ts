import type { Expense, Order, OtherIncome } from '../types';
import { EXPENSE_CATEGORY_LABELS, round2, SALES_INCOME_CATEGORIES } from './accounting';
import { getLocalDateStr } from './dateUtils';
import { cartItemUnitCost } from './recipeUtils';
import { countsAsRevenue } from './revenue';

/*
 * The sales calendar: a month day by day, with what each day sold, what its dishes cost (by their
 * recipes) and its share of the month's running costs, so each day shows a net profit.
 *
 * - Ingredient purchases are stock, not a day's cost: the dishes sold carry their recipe cost
 *   instead (a big shopping day does not look like a loss). Equipment is an asset.
 * - Running costs (wages, rent, gas and power, supplies…) are spread evenly over the days the shop
 *   sold something that month (เกลี่ย), so paying a week's rent on one day does not swing that day.
 * - Sales typed in by hand (ยอดขายหน้าร้าน) count as sales; their dishes are unknown, so their cost
 *   is estimated at the month's food-cost ratio of the bills.
 */

export type DayStatus = 'sale' | 'missing' | 'closed' | 'future';

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  status: DayStatus;
  sales: number;
  /** Of which typed in by hand */
  manualSales: number;
  bills: number;
  cogs: number;
  /** The day's share of the month's running costs */
  expenses: number;
  net: number;
}

export interface CalendarMonth {
  month: string; // YYYY-MM
  days: CalendarDay[];
  sales: number;
  manualSales: number;
  bills: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  expenseGroups: { category: string; label: string; amount: number }[];
  net: number;
  openDays: number;
  missingDays: number;
  /** Not costs of the month (shown for reference): ingredients bought, equipment bought */
  stockBought: number;
  equipmentBought: number;
  /** Food cost of the bills (cogs / sales), used for hand-typed sales */
  foodCostRatio: number;
}

/** Short names of the running-cost groups (the calendar's month summary) */
export const COST_GROUP_LABELS: Record<string, string> = {
  salary: 'ค่าแรง',
  rent: 'ค่าเช่า',
  utilities: 'น้ำ/ไฟ/แก๊ส',
  supplies: 'วัสดุ',
  marketing: 'การตลาด',
  other: 'อื่น ๆ'
};

/** Ingredient purchases are stock (costed when sold); equipment is an asset */
const NOT_RUNNING = new Set(['raw_material', 'equipment']);

const own = (branchId: string, b?: string) => branchId === 'all' || !b || b === branchId;
const daysIn = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export const orderCost = (o: Order) => (o.items || []).reduce((s, it) => s + cartItemUnitCost(it) * (it.quantity || 0), 0);

export function calendarMonth(
  month: string,
  data: { orders: Order[]; expenses: Expense[]; incomes?: OtherIncome[] },
  branchId: string,
  today: string
): CalendarMonth {
  const n = daysIn(month);
  const dates = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  const pos = new Map<string, { sales: number; bills: number; cogs: number }>();
  for (const o of data.orders) {
    if (!o.createdAt || !own(branchId, o.branchId) || !countsAsRevenue(o)) continue;
    const d = getLocalDateStr(o.createdAt);
    if (!d.startsWith(month)) continue;
    const x = pos.get(d) || { sales: 0, bills: 0, cogs: 0 };
    x.sales += o.grandTotal || 0;
    x.bills += 1;
    x.cogs += orderCost(o);
    pos.set(d, x);
  }
  const manual = new Map<string, number>();
  for (const i of data.incomes || []) {
    if (!i.date || !own(branchId, i.branchId) || !SALES_INCOME_CATEGORIES.includes(i.category)) continue;
    const d = getLocalDateStr(i.date);
    if (d.startsWith(month)) manual.set(d, (manual.get(d) || 0) + (i.amount || 0));
  }
  const monthExpenses = data.expenses.filter(e => e.date && own(branchId, e.branchId) && getLocalDateStr(e.date).startsWith(month));
  const spentOn = new Set(monthExpenses.map(e => getLocalDateStr(e.date)));

  const posSales = [...pos.values()].reduce((s, x) => s + x.sales, 0);
  const posCogs = [...pos.values()].reduce((s, x) => s + x.cogs, 0);
  const foodCostRatio = posSales > 0 ? posCogs / posSales : 0.35;

  const groups = new Map<string, number>();
  let stockBought = 0;
  let equipmentBought = 0;
  for (const e of monthExpenses) {
    const amount = e.amount || 0;
    if (e.category === 'raw_material') stockBought += amount;
    else if (e.category === 'equipment') equipmentBought += amount;
    if (NOT_RUNNING.has(e.category)) continue;
    groups.set(e.category, (groups.get(e.category) || 0) + amount);
  }
  const running = [...groups.values()].reduce((s, v) => s + v, 0);

  const base = dates.map(date => {
    const p = pos.get(date);
    const m = manual.get(date) || 0;
    const sales = (p?.sales || 0) + m;
    const status: DayStatus = date > today ? 'future' : sales > 0 ? 'sale' : spentOn.has(date) ? 'missing' : 'closed';
    return { date, status, sales, manualSales: m, bills: p?.bills || 0, cogs: (p?.cogs || 0) + m * foodCostRatio };
  });
  const openDays = base.filter(d => d.status === 'sale').length;
  const share = openDays > 0 ? running / openDays : 0;
  const days: CalendarDay[] = base.map(d => {
    const expenses = d.status === 'sale' ? share : 0;
    return { ...d, sales: round2(d.sales), manualSales: round2(d.manualSales), cogs: round2(d.cogs), expenses: round2(expenses), net: round2(d.sales - d.cogs - expenses) };
  });

  const sales = round2(days.reduce((s, d) => s + d.sales, 0));
  const cogs = round2(days.reduce((s, d) => s + d.cogs, 0));
  // Running costs of a month with no sales yet stay in the month's total (nothing to spread them over)
  const expenses = round2(running);
  return {
    month,
    days,
    sales,
    manualSales: round2(days.reduce((s, d) => s + d.manualSales, 0)),
    bills: days.reduce((s, d) => s + d.bills, 0),
    cogs,
    grossProfit: round2(sales - cogs),
    expenses,
    expenseGroups: [...groups.entries()]
      .map(([category, amount]) => ({ category, label: COST_GROUP_LABELS[category] || EXPENSE_CATEGORY_LABELS[category as keyof typeof EXPENSE_CATEGORY_LABELS] || category, amount: round2(amount) }))
      .sort((a, b) => b.amount - a.amount),
    net: round2(sales - cogs - expenses),
    openDays,
    missingDays: days.filter(d => d.status === 'missing').length,
    stockBought: round2(stockBought),
    equipmentBought: round2(equipmentBought),
    foodCostRatio
  };
}

/** One day's bills by hour and its best-selling dishes */
export function dayBreakdown(orders: Order[], date: string, branchId: string) {
  const bills = orders.filter(o => o.createdAt && own(branchId, o.branchId) && countsAsRevenue(o) && getLocalDateStr(o.createdAt) === date);
  const hours = new Map<number, { bills: number; sales: number }>();
  const dishes = new Map<string, { name: string; qty: number; sales: number }>();
  for (const o of bills) {
    // Thai time
    const h = new Date(new Date(o.createdAt).getTime() + 7 * 3600_000).getUTCHours();
    const x = hours.get(h) || { bills: 0, sales: 0 };
    x.bills += 1;
    x.sales += o.grandTotal || 0;
    hours.set(h, x);
    for (const it of o.items || []) {
      const name = it.menuItem?.name || 'ไม่ทราบเมนู';
      const dsh = dishes.get(name) || { name, qty: 0, sales: 0 };
      dsh.qty += it.quantity || 0;
      dsh.sales += it.totalPrice || 0;
      dishes.set(name, dsh);
    }
  }
  return {
    bills,
    hours: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, bills: v.bills, sales: round2(v.sales) })),
    dishes: [...dishes.values()].sort((a, b) => b.qty - a.qty).slice(0, 5).map(d => ({ ...d, sales: round2(d.sales) }))
  };
}
