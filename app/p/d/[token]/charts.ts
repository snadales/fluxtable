import { init, use as registerCharts } from 'echarts/core';
import { BarChart, LineChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

registerCharts([BarChart, LineChart, GridComponent, TooltipComponent, CanvasRenderer]);
export { init };
