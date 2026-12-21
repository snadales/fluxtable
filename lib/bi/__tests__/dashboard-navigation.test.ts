import { expect, it, vi } from 'vitest';
import { useDashboardStore } from '../state/dashboard-store';

it('el refresco conserva la pestaña activa mientras siga disponible', async () => {
  const tabs = [{ id: 'primera' }, { id: 'segunda' }];
  const state = useDashboardStore.getState();
  vi.stubGlobal('fetch', async () => Response.json({ dashboard: { id: 'informe', tabs } }));
  try {
    await state.selectDashboard('informe');
    state.setActiveTab('segunda');
    await state.refreshActiveDashboard();
    expect(useDashboardStore.getState().activeTabId).toBe('segunda');
    tabs.pop();
    await state.refreshActiveDashboard();
    expect(useDashboardStore.getState().activeTabId).toBe('primera');
  } finally {
    useDashboardStore.setState(state, true);
    vi.unstubAllGlobals();
  }
});
