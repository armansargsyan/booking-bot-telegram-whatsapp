import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { type ColumnChart, SERIES_META } from './stats-charts';

/**
 * A column chart in plain HTML: hairline gridlines with count ticks, columns
 * (stacked by series) growing from one baseline, the busiest value on its
 * cap, a tooltip per column on hover. The picture is one `role="img"` with
 * `label` as its text alternative; the page pairs it with a data table.
 */
@Component({
  selector: 'app-column-chart',
  template: `
    <div class="flex gap-2 pt-5">
      <div
        class="relative w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
        [style.height.px]="height"
        aria-hidden="true"
      >
        @for (tick of chart().ticks; track tick) {
          <span
            class="absolute right-0 translate-y-1/2 leading-none"
            [style.bottom.%]="tickPct(tick)"
            >{{ tick }}</span
          >
        }
      </div>
      <div class="min-w-0 flex-1">
        <div
          class="relative"
          role="img"
          [style.height.px]="height"
          [attr.aria-label]="label()"
          data-testid="chart-plot"
        >
          @for (tick of chart().ticks; track tick) {
            <div
              class="absolute inset-x-0 border-t"
              [style.bottom.%]="tickPct(tick)"
            ></div>
          }
          <ol class="absolute inset-0 flex items-end gap-0.5">
            @for (column of chart().columns; track column.key; let i = $index) {
              <li
                class="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end hover:bg-muted/60"
                data-testid="chart-column"
              >
                @if (column.peak) {
                  <span
                    class="absolute mb-1 text-xs leading-none font-medium tabular-nums"
                    [style.bottom.%]="column.pct"
                    data-testid="chart-peak"
                    >{{ column.total }}</span
                  >
                }
                <div
                  class="flex w-full max-w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t-[4px]"
                  [style.height.%]="column.pct"
                >
                  @for (segment of column.segments; track segment.series) {
                    <div
                      class="min-h-px w-full basis-0"
                      [class]="meta[segment.series].swatch"
                      [style.flex-grow]="segment.value"
                    ></div>
                  }
                </div>
                <div
                  class="pointer-events-none absolute top-0 z-10 hidden min-w-max flex-col gap-0.5 rounded-md border bg-popover px-2 py-1.5 text-xs text-popover-foreground shadow-md group-hover:flex"
                  [class]="tooltipAlign(i)"
                  data-testid="chart-tooltip"
                >
                  <span class="text-muted-foreground">{{
                    column.heading
                  }}</span>
                  <span class="font-semibold">{{ column.totalLabel }}</span>
                  @if (stacked()) {
                    @for (segment of column.segments; track segment.series) {
                      <span class="inline-flex items-center gap-1.5">
                        <span
                          class="h-0.5 w-3 rounded-full"
                          [class]="meta[segment.series].swatch"
                        ></span>
                        <span class="font-medium tabular-nums">{{
                          segment.value
                        }}</span>
                        <span class="text-muted-foreground">{{
                          meta[segment.series].label
                        }}</span>
                      </span>
                    }
                  }
                </div>
              </li>
            }
          </ol>
        </div>
        <ol class="mt-1 flex gap-0.5" aria-hidden="true">
          @for (column of chart().columns; track column.key) {
            <li
              class="flex min-w-0 flex-1 overflow-visible text-center text-xs leading-tight whitespace-pre text-muted-foreground"
              [class]="labelAlign(column.axisLabel, $first, $last)"
            >
              {{ column.axisLabel }}
            </li>
          }
        </ol>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColumnChartView {
  readonly chart = input.required<ColumnChart>();
  /** The text alternative of the picture. */
  readonly label = input.required<string>();
  /** Lists each series in the tooltip (stacked charts). */
  readonly stacked = input(false);

  protected readonly height = 192;
  protected readonly meta = SERIES_META;

  private readonly top = computed(() => {
    const ticks = this.chart().ticks;
    return ticks[ticks.length - 1] ?? 1;
  });

  protected tickPct(tick: number): number {
    return (tick / this.top()) * 100;
  }

  /**
   * Centers axis labels under their column; with narrow columns the edge
   * labels align inwards, so they don't stick out of the chart.
   */
  protected labelAlign(label: string, first: boolean, last: boolean): string {
    // Day labels ("30 Nov") are wider than a column of a 30-day chart.
    const narrow = this.chart().columns.length > 7 && label.length > 3;
    if (narrow && first) return 'justify-start';
    if (narrow && last) return 'justify-end';
    return 'justify-center';
  }

  /** Keeps the tooltip inside the chart: edge columns align it inwards. */
  protected tooltipAlign(index: number): string {
    const third = this.chart().columns.length / 3;
    if (index < third) return 'left-0';
    if (index >= 2 * third) return 'right-0';
    return 'left-1/2 -translate-x-1/2';
  }
}
