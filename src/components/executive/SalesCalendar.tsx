import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { usePOS } from '../../context/POSContext';
import type { Expense, Order, OtherIncome } from '../../types';
import { getLocalDateStr } from '../../utils/dateUtils';
import { isVatRegistered } from '../../utils/accounting';
import { calendarMonth, COST_GROUP_LABELS, dayBreakdown, dayOf, type CalendarDay } from '../../utils/salesCalendar';

type Metric = 'sales' | 'net' | 'bills' | 'cost';

const money = (n: number) => (Number(n) || 0).toLocaleString('th-TH', { maximumFractionDigits: 0 });
const short = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : money(n));
const pctOf = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);
const monthTitle = (ym: string) => new Date(`${ym}-01T12:00:00`).toLocaleDateString('th-TH', { month: 'long', year: 'numeric' });
const dayTitle = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const addMonth = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
const WEEK = ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'];

/**
 * ปฏิทินยอดขาย: the month day by day (sales, net profit, bills or food cost), shaded by the figure,
 * with the month's sales, ingredient cost, running costs (spread over the open days) and net profit
 * below. A day opens its breakdown: profit, sales by hour, best dishes and its bills.
 */
export const SalesCalendar: React.FC<{
  orders: Order[];
  expenses: Expense[];
  incomes: OtherIncome[];
  branchId: string;
  onOpenBills: (day: string) => void;
}> = ({ orders, expenses, incomes, branchId, onOpenBills }) => {
  const { loadHistory, settings } = usePOS();
  const vatRegistered = isVatRegistered(settings);
  // Today moves on at midnight on a till left open (checked every minute and when the screen comes back)
  const [today, setToday] = useState(() => getLocalDateStr(new Date()));
  useEffect(() => {
    const tick = () => setToday(getLocalDateStr(new Date()));
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
      document.removeEventListener('visibilitychange', tick);
    };
  }, []);
  const [month, setMonth] = useState(() => getLocalDateStr(new Date()).slice(0, 7));
  // Still on the month that just ended: follow today into the new month
  const lastToday = React.useRef(today);
  useEffect(() => {
    if (lastToday.current.slice(0, 7) !== today.slice(0, 7) && month === lastToday.current.slice(0, 7)) setMonth(today.slice(0, 7));
    lastToday.current = today;
  }, [today, month]);
  const [metric, setMetric] = useState<Metric>('sales');
  const [picked, setPicked] = useState<string | null>(null);
  // An older month is read from the cloud once (the device keeps the recent weeks)
  useEffect(() => {
    void loadHistory(`${month}-01`);
  }, [month, loadHistory]);

  const m = useMemo(
    () => calendarMonth(month, { orders, expenses, incomes }, branchId, today, { vatRegistered, usefulLifeYears: settings.equipmentUsefulLifeYears }),
    [month, orders, expenses, incomes, branchId, today, vatRegistered, settings.equipmentUsefulLifeYears]
  );
  const value = (d: CalendarDay) => (metric === 'sales' ? d.sales : metric === 'net' ? d.net : metric === 'bills' ? d.bills : pctOf(d.cogs, d.sales));
  const open = m.days.filter(d => d.status === 'sale');
  const top = Math.max(1, ...open.map(d => Math.abs(value(d))));
  const best = open.length ? open.reduce((a, b) => (b.sales > a.sales ? b : a)).date : '';
  const lead = new Date(`${month}-01T12:00:00`).getDay();

  const cell = (d: CalendarDay) => {
    const day = Number(d.date.slice(8));
    const ring = picked === d.date ? 'ring-2 ring-sky-400' : '';
    if (d.status === 'future') return <div key={d.date} className="h-16 rounded-lg bg-slate-900/40 p-1 text-[10px] text-slate-600">{day}</div>;
    if (d.status === 'closed')
      return (
        <div key={d.date} className={`h-16 rounded-lg bg-slate-800/70 p-1 flex flex-col text-[10px] ${ring}`}>
          <span className="font-bold text-slate-300">{day}</span>
          <span className="mt-auto text-slate-500">ปิด</span>
        </div>
      );
    if (d.status === 'missing')
      return (
        <button key={d.date} type="button" onClick={() => setPicked(d.date)} className={`h-16 rounded-lg bg-amber-950/60 border border-dashed border-amber-500 p-1 flex flex-col text-left text-[9.5px] leading-tight ${ring}`}>
          <span className="font-bold text-slate-100 text-[10px]">{day}</span>
          <span className="mt-auto text-amber-300">⚠️ ไม่มียอด</span>
        </button>
      );
    const v = value(d);
    const strength = 0.18 + 0.72 * (Math.abs(v) / top);
    const bg = metric === 'net' && v < 0 ? `rgba(244,63,94,${strength})` : metric === 'cost' ? `rgba(56,189,248,${0.15 + 0.7 * Math.min(1, v / 60)})` : `rgba(245,158,11,${strength})`;
    return (
      <button key={d.date} type="button" onClick={() => setPicked(d.date)} style={{ background: bg }} className={`h-16 rounded-lg p-1 flex flex-col text-left ${ring}`}>
        <span className="font-bold text-white text-[10px]">
          {day}
          {d.date === best && ' 🏆'}
          {d.date === today && <span className="text-sky-300"> •</span>}
        </span>
        <span className="mt-auto font-black text-white text-[12.5px] leading-tight">{metric === 'bills' ? v : metric === 'cost' ? `${v}%` : short(v)}</span>
        <span className="text-[9px] text-amber-50/90">{metric === 'bills' ? `฿${short(d.sales)}` : d.bills ? `${d.bills} บิล${d.manualSales ? ' ✍' : ''}` : 'บันทึกเอง ✍'}</span>
      </button>
    );
  };

  const row = (label: React.ReactNode, amount: number, tone = 'text-slate-100', note?: string, strong = false) => (
    <div className={`flex items-center justify-between gap-2 py-1.5 ${strong ? 'border-t-2 border-slate-600 mt-1 pt-2' : 'border-b border-slate-800/70'}`}>
      <span className={`text-xs ${strong ? 'font-black text-emerald-300' : 'text-slate-300'}`}>
        {label}
        {note && <span className="block text-[10px] text-slate-500">{note}</span>}
      </span>
      <span className={`font-mono text-right ${strong ? 'text-base font-black' : 'text-sm'} ${tone}`}>
        {money(amount)}
        <span className="text-[10px] text-slate-500 ml-1.5">{pctOf(Math.abs(amount), m.sales)}%</span>
      </span>
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <button type="button" aria-label="เดือนก่อน" onClick={() => setMonth(addMonth(month, -1))} className="p-2 text-slate-300">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="font-black text-slate-100">{monthTitle(month)}</span>
          <button type="button" aria-label="เดือนถัดไป" disabled={month >= today.slice(0, 7)} onClick={() => setMonth(addMonth(month, 1))} className="p-2 text-slate-300 disabled:opacity-30">
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>
        <div className="grid grid-cols-4 rounded-xl border border-slate-700 overflow-hidden text-[11px]" role="radiogroup" aria-label="ตัวเลขในช่อง">
          {(
            [
              ['sales', 'ยอดขาย'],
              ['net', 'กำไรสุทธิ'],
              ['bills', 'จำนวนบิล'],
              ['cost', 'ต้นทุน %']
            ] as [Metric, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={metric === id} onClick={() => setMetric(id)} className={`py-1.5 font-bold ${metric === id ? 'bg-slate-700 text-white' : 'text-slate-400'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[10px]">
          {WEEK.map((w, i) => (
            <div key={w} className={i === 0 || i === 6 ? 'text-rose-300' : 'text-slate-400'}>
              {w}
            </div>
          ))}
          {Array.from({ length: lead }, (_, i) => (
            <div key={`e${i}`} />
          ))}
          {m.days.map(cell)}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-400">
          <span>
            <i className="inline-block w-3 h-3 rounded align-[-2px] mr-1" style={{ background: 'rgba(245,158,11,.3)' }} />
            ขายน้อย
          </span>
          <span>
            <i className="inline-block w-3 h-3 rounded align-[-2px] mr-1" style={{ background: 'rgba(245,158,11,.9)' }} />
            ขายมาก
          </span>
          {metric === 'net' && (
            <span>
              <i className="inline-block w-3 h-3 rounded align-[-2px] mr-1 bg-rose-500" />
              ขาดทุน
            </span>
          )}
          <span>
            <i className="inline-block w-3 h-3 rounded align-[-2px] mr-1 bg-slate-700" />
            ปิดร้าน
          </span>
          <span>
            <i className="inline-block w-3 h-3 rounded align-[-2px] mr-1 border border-dashed border-amber-500" />
            จ่ายค่าใช้จ่ายประจำแต่ไม่มียอดขาย
          </span>
          <span>✍ มียอดขายที่บันทึกเอง</span>
        </div>
      </div>

      {/* The month: sales, ingredient cost, running costs, net profit */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-3">
        <div className="flex items-center justify-between mb-1">
          <span className="font-black text-slate-100 text-sm">สรุป{monthTitle(month)}</span>
          <span className="text-[10.5px] text-slate-400">
            {m.bills.toLocaleString('th-TH')} บิล · เปิด {m.openDays} วัน
          </span>
        </div>
        {row(vatRegistered ? 'ยอดขาย (ก่อน VAT)' : 'ยอดขาย', m.sales, 'text-slate-100', m.manualSales ? `รวมยอดที่บันทึกเอง ฿${money(m.manualSales)}` : undefined)}
        {row(m.cogsFromPurchases ? '− ต้นทุนวัตถุดิบ (ยอดซื้อวัตถุดิบ: ไม่มีบิลที่มีสูตร)' : '− ต้นทุนวัตถุดิบ (ตามสูตรของเมนูที่ขาย)', -m.cogs, 'text-rose-300')}
        {row('= กำไรขั้นต้น', m.grossProfit, 'text-slate-100')}
        {row(
          '− ค่าใช้จ่าย (เกลี่ยเท่ากันทุกวันที่เปิด)',
          -m.expenses,
          'text-rose-300',
          m.expenseGroups.length ? m.expenseGroups.map(g => `${g.label} ${money(g.amount)}`).join(' · ') : 'ยังไม่มีค่าใช้จ่ายเดือนนี้'
        )}
        {row('= กำไรสุทธิ', m.net, m.net >= 0 ? 'text-emerald-300' : 'text-rose-300', undefined, true)}
        <p className="text-[10px] text-slate-500 mt-2">
          {m.cogsFromPurchases ? `เดือนนี้บิลไม่มีต้นทุนตามสูตร จึงใช้ยอดซื้อวัตถุดิบ ฿${money(m.stockBought)} เป็นต้นทุน (เหมือนงบกำไรขาดทุน)` : `ซื้อวัตถุดิบเดือนนี้ ฿${money(m.stockBought)} ไม่นับซ้ำ (คิดเป็นต้นทุนตอนขายแล้ว)`}{m.equipmentBought ? ` · ซื้ออุปกรณ์ ฿${money(m.equipmentBought)} เป็นทรัพย์สิน (หักเป็นค่าเสื่อม)` : ''}
        </p>
        {m.missingDays > 0 && <p className="text-[11px] text-amber-300 mt-1">⚠️ {m.missingDays} วันจ่ายค่าใช้จ่ายประจำแต่ไม่มียอดขาย (ลืมบันทึก?) กำไรอาจไม่ตรงกับความจริง</p>}
      </div>

      {picked && (
        <DaySheet
          day={m.days.find(d => d.date === picked)!}
          orders={orders}
          expenses={expenses}
          branchId={branchId}
          onClose={() => setPicked(null)}
          onOpenBills={() => {
            onOpenBills(picked);
            setPicked(null);
          }}
        />
      )}
    </div>
  );
};

const DaySheet: React.FC<{ day: CalendarDay; orders: Order[]; expenses: Expense[]; branchId: string; onClose: () => void; onOpenBills: () => void }> = ({
  day,
  orders,
  expenses,
  branchId,
  onClose,
  onOpenBills
}) => {
  const b = useMemo(() => dayBreakdown(orders, day.date, branchId), [orders, day.date, branchId]);
  const paid = expenses.filter(e => e.date && dayOf(e.date) === day.date && (branchId === 'all' || !e.branchId || e.branchId === branchId));
  const topHour = Math.max(1, ...b.hours.map(h => h.sales));
  const line = (label: React.ReactNode, v: number, tone = 'text-slate-100', strong = false) => (
    <div className={`flex justify-between gap-2 py-1.5 ${strong ? 'border-t-2 border-slate-600 pt-2' : 'border-b border-slate-800/70'}`}>
      <span className={`text-xs ${strong ? 'font-black text-emerald-300' : 'text-slate-300'}`}>{label}</span>
      <span className={`font-mono ${strong ? 'font-black text-base' : 'text-sm'} ${tone}`}>{money(v)}</span>
    </div>
  );
  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/70" role="dialog" aria-label={`รายละเอียด ${day.date}`} onClick={onClose}>
      <div className="w-full max-w-md max-h-[88vh] overflow-y-auto bg-slate-900 border border-slate-700 rounded-t-3xl sm:rounded-3xl p-4 space-y-3" onClick={e => e.stopPropagation()}>
        <div className="mx-auto w-10 h-1 rounded bg-slate-600 sm:hidden" />
        <div className="flex items-center justify-between">
          <span className="font-black text-slate-100">{dayTitle(day.date)}</span>
          <button type="button" aria-label="ปิด" onClick={onClose} className="p-1 text-slate-400">
            <X className="w-5 h-5" />
          </button>
        </div>
        {day.status === 'missing' && <div className="p-2.5 rounded-xl border border-amber-600/60 bg-amber-950/30 text-[11px] text-amber-200">⚠️ วันนี้มีค่าใช้จ่ายแต่ไม่มียอดขาย: ร้านปิด หรือลืมบันทึกการขาย?</div>}
        {day.status === 'sale' && (
          <div>
            {line(
              <>
                ยอดขาย{' '}
                <span className="text-[10px] text-slate-500">
                  {day.bills} บิล{day.bills ? ` · เฉลี่ย ${money((day.sales - day.manualSales) / day.bills)}` : ''}
                  {day.manualSales ? ` · บันทึกเอง ฿${money(day.manualSales)}` : ''}
                </span>
              </>,
              day.sales
            )}
            {line(`− ต้นทุนวัตถุดิบ (${pctOf(day.cogs, day.sales)}%)`, -day.cogs, 'text-rose-300')}
            {line('− ค่าใช้จ่ายส่วนของวันนี้ (เกลี่ย)', -day.expenses, 'text-rose-300')}
            {line(`= กำไรสุทธิ (${pctOf(day.net, day.sales)}%)`, day.net, day.net >= 0 ? 'text-emerald-300' : 'text-rose-300', true)}
          </div>
        )}
        {b.hours.length > 0 && (
          <div>
            <div className="text-[11px] text-slate-400 mb-1">ช่วงเวลาที่ขาย</div>
            {b.hours.map(h => (
              <div key={h.hour} className="flex items-center gap-2 text-xs py-1">
                <span className="w-20 text-slate-300">
                  {h.hour}:00–{h.hour + 1}:00
                </span>
                <span className="w-8 text-right font-mono text-slate-400">{h.bills}</span>
                <span className="w-16 text-right font-mono text-slate-100">{money(h.sales)}</span>
                <span className="flex-1 h-2 rounded bg-slate-800">
                  <span className="block h-2 rounded bg-amber-500" style={{ width: `${(h.sales / topHour) * 100}%` }} />
                </span>
              </div>
            ))}
          </div>
        )}
        {b.dishes.length > 0 && (
          <div>
            <div className="text-[11px] text-slate-400 mb-1">เมนูขายดี</div>
            {b.dishes.map(d => (
              <div key={d.name} className="flex justify-between text-xs py-1 border-b border-slate-800/60">
                <span className="text-slate-200 truncate">{d.name}</span>
                <span className="font-mono text-slate-300 shrink-0">
                  {d.qty} จาน · {money(d.sales)}
                </span>
              </div>
            ))}
          </div>
        )}
        {paid.length > 0 && (
          <div>
            <div className="text-[11px] text-slate-400 mb-1">จ่ายจริงวันนี้ (ยอดเต็ม ก่อนเกลี่ย)</div>
            {paid.map(e => (
              <div key={e.id} className="flex justify-between text-xs py-1 border-b border-slate-800/60">
                <span className="text-slate-300 truncate">
                  {e.title} <span className="text-[10px] text-slate-500">{COST_GROUP_LABELS[e.category] || (e.category === 'raw_material' ? 'วัตถุดิบ' : e.category === 'equipment' ? 'อุปกรณ์' : '')}</span>
                </span>
                <span className="font-mono text-slate-200 shrink-0">{money(e.amount)}</span>
              </div>
            ))}
          </div>
        )}
        {day.bills > 0 && (
          <button type="button" onClick={onOpenBills} className="w-full h-11 rounded-xl border border-slate-700 text-sky-300 text-xs font-bold">
            🧾 ดูบิลทั้ง {day.bills} ใบของวันนี้ ›
          </button>
        )}
      </div>
    </div>
  );
};
