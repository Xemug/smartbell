import {
  iconCalendarCheck,
  iconCow,
  iconGroups,
  iconHome,
  iconReport,
  type Glyph,
} from '../ui/icons/glyphs';
import { TASKS_PATH } from '../features/tasks/taskList';

/** The General dashboard: the first screen after opening the app. */
export const HOME_PATH = '/';

export type NavId = 'inicio' | 'tareas' | 'vacas' | 'grupos' | 'reportes';

export interface NavItem {
  id: NavId;
  path: string;
  icon: Glyph;
  /** Other sections that belong to this tab and keep it lit: milk, from the Reportes KPI. */
  sections?: string[];
}

/** The same five on both layouts (founder, 2026-12-23). Ranchos and users are in the avatar menu. */
export const navItems: NavItem[] = [
  { id: 'inicio', path: HOME_PATH, icon: iconHome },
  { id: 'tareas', path: TASKS_PATH, icon: iconCalendarCheck },
  { id: 'vacas', path: '/vacas', icon: iconCow },
  { id: 'grupos', path: '/grupos', icon: iconGroups },
  { id: 'reportes', path: '/reportes', icon: iconReport, sections: ['/leche'] },
];
