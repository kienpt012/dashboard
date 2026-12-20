import {
  Bell, Building2, Calculator, CalendarDays, CalendarRange, ChartLine, ChartPie, CircleGauge,
  ClipboardCheck, Clock, CloudSun, FilePlus2, Files, History, Hourglass, Inbox, Link, ListChecks,
  MessageSquareText, NotebookPen, Pin, Send, SquareCheckBig, Target, Timer,
} from 'lucide-react';
import type { WidgetType } from './model';

const icons = {
  clock: Clock, weather: CloudSun, notes: NotebookPen, tasks: SquareCheckBig,
  focus: Timer, calendar: CalendarDays, ioc: ChartPie, work: ListChecks,
  api: ChartLine, embed: Link, calculator: Calculator, countdown: Hourglass,
  'my-targets': Target, 'target-chart': CircleGauge, alerts: Bell, approvals: ClipboardCheck,
  departments: Building2, feedback: MessageSquareText, documents: Files, activity: History,
  'sent-notes': Send, agenda: CalendarRange, pins: Pin, proposals: FilePlus2,
};

export function WidgetIcon({ type }: { type: WidgetType }) {
  const Icon = icons[type] ?? Inbox;
  return <Icon size="1em" strokeWidth={1.8} />;
}
