import { money } from "@/lib/cashflow/model";
import { treemap, type TreemapItem } from "@/lib/cashflow/treemap";

const FILLS = ["#c8b48a", "#8ea58d", "#d7a394", "#9aabba", "#d2c48a", "#a8b89a", "#c4a48a", "#b7c4a3", "#d8c3b0", "#8d99ae"];

type Slice = { name: string; amount: number };

export function CajaCharts({
  accounts,
  gastos,
  monthName,
}: {
  accounts: TreemapItem[];
  gastos: Slice[];
  monthName: string;
}) {
  const tiles = treemap(accounts, 100, 64);
  const total = accounts.reduce((sum, item) => sum + item.amount, 0);
  const spent = gastos.reduce((sum, item) => sum + item.amount, 0);

  return (
    <div className="mt-4 space-y-4">
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted">Cuentas</h2>
        {tiles.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">Todavía no hay plata cargada para armar el mapa.</p>
        ) : (
          <div className="relative h-56 overflow-hidden rounded-xl border border-line">
            {tiles.map((tile, index) => (
              <div
                key={tile.id}
                className="absolute flex flex-col justify-center overflow-hidden px-1.5 py-1"
                style={{
                  left: `${tile.x}%`,
                  top: `${(tile.y / 64) * 100}%`,
                  width: `${tile.w}%`,
                  height: `${(tile.h / 64) * 100}%`,
                  background: FILLS[index % FILLS.length],
                  color: "#16170f",
                }}
                title={`${tile.name} ${money(tile.amount)}`}
              >
                {tile.h > 12 ? <p className="truncate text-[10px] font-medium leading-tight">{tile.name}</p> : null}
                <p className="truncate text-[11px] font-medium leading-none tabular-nums">{tileMoney(tile.amount)}</p>
              </div>
            ))}
          </div>
        )}
        {total > 0 ? (
          <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
            {tiles.map((tile, index) => (
                <li key={tile.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-sm" style={{ background: FILLS[index % FILLS.length] }} />
                    <span className="truncate text-muted">{tile.name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-fg">{money(tile.amount)}</span>
                </li>
              ))}
          </ul>
        ) : null}
      </section>
      <section>
        <h2 className="mb-2 text-sm font-medium text-muted">Gastos {monthName}</h2>
        {gastos.length === 0 ? (
          <p className="rounded-xl border border-line bg-surface px-4 py-6 text-sm text-muted">No hay gastos de este mes para la torta.</p>
        ) : (
          <div className="rounded-xl border border-line bg-surface px-4 py-4">
            <Pie slices={gastos} />
            <ul className="mt-3 space-y-1">
              {gastos.map((slice, index) => (
                <li key={slice.name} className="flex items-center justify-between gap-3 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2.5 shrink-0 rounded-sm" style={{ background: FILLS[index % FILLS.length] }} />
                    <span className="truncate text-fg">{slice.name}</span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted">{money(slice.amount)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-faint">Salidas del mes, {money(spent)}.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function tileMoney(value: number): string {
  return new Intl.NumberFormat("es-AR", { maximumFractionDigits: 0 }).format(value);
}

function Pie({ slices }: { slices: Slice[] }) {
  const total = slices.reduce((sum, slice) => sum + slice.amount, 0);
  let angle = -Math.PI / 2;
  const paths = slices.map((slice, index) => {
    const sweep = (slice.amount / total) * Math.PI * 2;
    const start = angle;
    const end = angle + Math.min(sweep, Math.PI * 2 - 0.0001);
    angle += sweep;
    return { d: donut(50, 50, 28, 46, start, end), fill: FILLS[index % FILLS.length], name: slice.name };
  });
  return (
    <svg viewBox="0 0 100 100" className="mx-auto h-44 w-44" role="img" aria-label="Torta de gastos">
      {paths.map((path) => (
        <path key={path.name} d={path.d} fill={path.fill}>
          <title>{path.name}</title>
        </path>
      ))}
    </svg>
  );
}

function donut(cx: number, cy: number, inner: number, outer: number, start: number, end: number): string {
  const point = (radius: number, theta: number) => [cx + radius * Math.cos(theta), cy + radius * Math.sin(theta)];
  const [x0, y0] = point(outer, start);
  const [x1, y1] = point(outer, end);
  const [x2, y2] = point(inner, end);
  const [x3, y3] = point(inner, start);
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${x0} ${y0} A ${outer} ${outer} 0 ${large} 1 ${x1} ${y1} L ${x2} ${y2} A ${inner} ${inner} 0 ${large} 0 ${x3} ${y3} Z`;
}
