import type { Expense, Order, OtherIncome } from '../types';
import { buildProfitAndLoss, EXPENSE_CATEGORY_LABELS, round2, SALES_INCOME_CATEGORIES, SGA_CATEGORIES } from './accounting';
import { orderVatBreakdown } from './orderUtils';
import { getLocalDateStr } from './dateUtils';
import { cartItemUnitCost } from './recipeUtils';
import { countsAsRevenue } from './revenue';

/*
 * The sales calendar: a month day by day, with what each day sold, what its dishes cost (by their
 * recipes) and its share of the month's running costs, so each day shows a net profit. The month's
 * figures follow the profit and loss statement (buildProfitAndLoss) so the two screens agree:
 *
 * - Sales are before VAT; costs leave out the input VAT the shop claims back.
 * - Ingredient purchases are stock: the dishes sold carry their recipe cost instead (a big shopping
 *   day does not look like a loss). In a month whose bills carry no cost (only sales typed in by
 *   hand), the purchases are the cost, as in the statement, shared by the days' sales.
 * - Equipment is an asset, charged as depreciation.
 * - Running costs (wages, rent, gas and power, supplies…, depreciation) are spread evenly over the
 *   days the shop sold something that month (เกลี่ย), so paying a week's rent on one day does not
 *   swing that day.
 * - Sales typed in by hand (ยอดขายหน้าร้าน) count as sales; their dishes are unknown, so in a month
 *   with costed bills their cost is estimated at the bills' food-cost ratio (the statement leaves it
 *   out, so the calendar's profit is a little lower there).
 */

export type DayStatus = 'sale' | 'missing' | 'closed' | 'future';

export interface CalendarDay {
  date: string; // YYYY-MM-DD
  status: DayStatus;
  /** Before VAT */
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
  /** The cost is the month's ingredient purchases (no bill carried a recipe cost) */
  cogsFromPurchases: boolean;
  grossProfit: number;
  expenses: number;
  expenseGroups: { category: string; label: string; amount: number }[];
  net: number;
  openDays: number;
  missingDays: number;
  /** Shown for reference: ingredients bought (stock), equipment bought (an asset) */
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
  other: 'อื่น ๆ',
  depreciation: 'ค่าเสื่อมอุปกรณ์'
};

/** The day of a record: a date is taken as written (no time zone shift), a moment on this device's clock */
export const dayOf = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : getLocalDateStr(date));

const daysIn = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
};

export const orderCost = (o: Order) => (o.items || []).reduce((s, it) => s + cartItemUnitCost(it) * (it.quantity || 0), 0);

export function calendarMonth(
  month: string,
  data: { orders: Order[]; expenses: Expense[]; incomes?: OtherIncome[] },
  branchId: string,
  today: string,
  opts: { vatRegistered?: boolean; usefulLifeYears?: number } = {}
): CalendarMonth {
  const vatRegistered = !!opts.vatRegistered;
  const all = branchId === 'all';
  // The statement's rule: an order belongs to its branch only; other records with no branch to every branch
  const ownOrder = (b?: string) => all || b === branchId;
  const own = (b?: string) => all || !b || b === branchId;
  const inMonth = (d: string) => dayOf(d).startsWith(month);
  const n = daysIn(month);
  const dates = Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);

  const pos = new Map<string, { sales: number; bills: number; cogs: number }>();
  for (const o of data.orders) {
    if (!o.createdAt || !ownOrder(o.branchId) || !countsAsRevenue(o)) continue;
    const d = dayOf(o.createdAt);
    if (!d.startsWith(month)) continue;
    const x = pos.get(d) || { sales: 0, bills: 0, cogs: 0 };
    x.sales += orderVatBreakdown(o).base;
    x.bills += 1;
    x.cogs += orderCost(o);
    pos.set(d, x);
  }
  const manual = new Map<string, number>();
  for (const i of data.incomes || []) {
    if (!i.date || !own(i.branchId) || !SALES_INCOME_CATEGORIES.includes(i.category)) continue;
    const d = dayOf(i.date);
    if (d.startsWith(month)) manual.set(d, (manual.get(d) || 0) + (i.amount || 0));
  }

  // The month's costs as the statement counts them (net of claimable VAT, depreciation for equipment)
  const pl = buildProfitAndLoss({ orders: [], expenses: data.expenses, incomes: [] }, { branchId, inPeriod: inMonth }, vatRegistered, {
    usefulLifeYears: opts.usefulLifeYears,
    today
  });
  const groups: { category: string; amount: number }[] = SGA_CATEGORIES.map(c => ({ category: c, amount: pl.expenses[c] || 0 }));
  if (pl.depreciation > 0) groups.push({ category: 'depreciation', amount: pl.depreciation });
  const running = groups.reduce((s, g) => s + g.amount, 0);
  const stockBought = pl.expenses.raw_material || 0;
  const equipmentBought = pl.expenses.equipment || 0;
  // A day the shop paid a running cost (not a market run or equipment) but sold nothing
  const paidRunning = new Set(
    data.expenses.filter(e => e.date && own(e.branchId) && inMonth(e.date) && SGA_CATEGORIES.includes(e.category)).map(e => dayOf(e.date))
  );

  const posSales = [...pos.values()].reduce((s, x) => s + x.sales, 0);
  const posCogs = [...pos.values()].reduce((s, x) => s + x.cogs, 0);
  const manualTotal = [...manual.values()].reduce((s, v) => s + v, 0);
  const cogsFromPurchases = posCogs === 0 && stockBought > 0;
  const allSales = posSales + manualTotal;
  const foodCostRatio = cogsFromPurchases ? (allSales > 0 ? stockBought / allSales : 0) : posSales > 0 ? posCogs / posSales : 0.35;

  const base = dates.map(date => {
    const p = pos.get(date);
    const m = manual.get(date) || 0;
    const sales = (p?.sales || 0) + m;
    const status: DayStatus = date > today ? 'future' : sales > 0 ? 'sale' : paidRunning.has(date) ? 'missing' : 'closed';
    const cogs = cogsFromPurchases ? sales * foodCostRatio : (p?.cogs || 0) + m * foodCostRatio;
    return { date, status, sales, manualSales: m, bills: p?.bills || 0, cogs };
  });
  const openDays = base.filter(d => d.status === 'sale').length;
  const share = openDays > 0 ? running / openDays : 0;
  const days: CalendarDay[] = base.map(d => {
    const expenses = d.status === 'sale' ? share : 0;
    return { ...d, sales: round2(d.sales), manualSales: round2(d.manualSales), cogs: round2(d.cogs), expenses: round2(expenses), net: round2(d.sales - d.cogs - expenses) };
  });

  const sales = round2(allSales);
  const cogs = round2(cogsFromPurchases ? (allSales > 0 ? stockBought : 0) : base.reduce((s, d) => s + d.cogs, 0));
  // Running costs of a month with no sales yet stay in the month's total (nothing to spread them over)
  const expenses = round2(running);
  return {
    month,
    days,
    sales,
    manualSales: round2(manualTotal),
    bills: days.reduce((s, d) => s + d.bills, 0),
    cogs,
    cogsFromPurchases,
    grossProfit: round2(sales - cogs),
    expenses,
    expenseGroups: groups
      .filter(g => g.amount > 0)
      .map(g => ({ category: g.category, label: COST_GROUP_LABELS[g.category] || EXPENSE_CATEGORY_LABELS[g.category as keyof typeof EXPENSE_CATEGORY_LABELS] || g.category, amount: round2(g.amount) }))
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
  const bills = orders.filter(o => o.createdAt && (branchId === 'all' || o.branchId === branchId) && countsAsRevenue(o) && dayOf(o.createdAt) === date);
  const hours = new Map<number, { bills: number; sales: number }>();
  const dishes = new Map<string, { name: string; qty: number; sales: number }>();
  for (const o of bills) {
    // This device's clock, as the day is
    const h = new Date(o.createdAt).getHours();
    const x = hours.get(h) || { bills: 0, sales: 0 };
    x.bills += 1;
    x.sales += orderVatBreakdown(o).base;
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
