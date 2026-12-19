import { useEffect, useMemo, useState } from "react";
import type { RegionSummary, MapCoordinate } from "../dstatus-theme";
import { getSdk } from "../sdk";

// North-polar azimuthal equidistant projection. Local/unknown regions stay in
// the filter list; they must not acquire invented geographical coordinates.
function polar(angle: number, radius: number) {
  const radians = (angle * Math.PI) / 180;
  return [radius * Math.sin(radians), radius * Math.cos(radians)];
}
function project([lon, lat]: MapCoordinate) {
  return polar(lon - 105, (88 * (90 - lat)) / 180);
}
const ticks = Array.from({ length: 120 }, (_, i) => {
  const a = polar(3 * i, i % 10 ? 82 : 77),
    b = polar(i * 3, 86);
  return "M" + a.join(" ") + "L" + b.join(" ");
}).join("");
const stars = Array.from({ length: 86 }, (_, i) => {
  const [x, y] = polar(i * 137.508, Math.sqrt(i / 86) * 78);
  return <circle key={i} cx={x} cy={y} r={i % 7 ? 0.55 : 1} />;
});
export function Astrolabe({
  regions,
  selected,
  hovered,
  select,
  hover,
}: {
  regions: RegionSummary[];
  selected: string[];
  hovered: string | null;
  select: (code: string) => void;
  hover: (code: string | null) => void;
}) {
  const ds = getSdk();
  const enabled = regions.length > 0;
  const [anchor, setAnchor] = useState<(code: string) => MapCoordinate | null>();
  const [failed, setFailed] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    if (!enabled || !ds.hasCapability("map")) return;
    let active = true;
    ds.load("map")
      .then(async (map) => {
        // SDK initializes its country index when the outline is loaded.
        if (!active) return;
        await map.outline();
        if (active) setAnchor(() => map.anchor.bind(map));
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [ds, attempt, enabled]);
  const points = useMemo(
    () =>
      regions.flatMap((r) => {
        const code = r.code;
        const coord = anchor && code && r.kind === "country" ? anchor(code) : null;
        if (!coord || !code) return [];
        const [x, y] = project(coord);
        return [{ x, y, code, region: r }];
      }),
    [regions, anchor],
  );
  const paths =
    ds.config.home.regionMap.arcs === false
      ? ""
      : points
          .slice(1)
          .map(({ x, y }) => `M${points[0].x} ${points[0].y} Q0 -12 ${x} ${y}`)
          .join("");
  return (
    <div className="atlas-chart">
      <svg viewBox="-176 -100 352 200" aria-label="区域星盘 · 北极方位等距投影" role="group">
        <g stroke="currentColor" fill="none" strokeWidth=".65">
          {[22, 44, 66, 81, 88, 92].map((r) => (
            <circle
              key={r}
              r={r}
              opacity={r === 88 ? 0.85 : 0.38}
              strokeDasharray={r === 66 ? "1 3" : undefined}
            />
          ))}
          <path d={ticks} opacity=".8" />
          {Array.from({ length: 6 }, (_, i) => (
            <path key={i} d="M-81 0H81" opacity=".23" transform={`rotate(${i * 30})`} />
          ))}
          <path d="M-159 0H-84M84 0H159M0 -99V-78M0 78V99" opacity=".68" />
          <ellipse rx="123" ry="40" transform="rotate(-26)" opacity=".55" />
          <ellipse rx="121" ry="39" transform="rotate(-26)" strokeDasharray="2 5" opacity=".45" />
          <path d={paths} stroke="var(--obs-mint)" opacity=".85" strokeDasharray="2 2" />
        </g>
        <g fill="currentColor" opacity=".75">
          {stars}
        </g>
        <path fill="currentColor" d="M0-9 1.8-2 8 0 1.8 2 0 9 -1.8 2 -8 0 -1.8-2Z" />
        <g fontSize="8" letterSpacing="1" fill="currentColor">
          <text x="-159" y="-6">
            AZ / 270°
          </text>
          <text x="159" y="-6" textAnchor="end">
            090° / AZ
          </text>
        </g>
        {points.map(({ x, y, region, code }) => {
          const active = selected.includes(code) || hovered === code;
          const label = `${region.name || code} · ${region.online}/${region.total} 在线`;
          return (
            <g
              key={code}
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-pressed={selected.includes(code)}
              transform={`translate(${x} ${y})`}
              onClick={() => select(code)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  select(code);
                }
              }}
              onMouseEnter={() => hover(code)}
              onMouseLeave={() => hover(null)}
              onFocus={() => hover(code)}
              onBlur={() => hover(null)}
              fill={region.online < region.total ? "var(--obs-critical,#df744e)" : "var(--obs-mint)"}
            >
              <title>{label}</title>
              <circle r={active ? 8 : 5} opacity=".23" />
              <circle r={active ? 3.5 : 2.4} />
            </g>
          );
        })}
      </svg>
      {failed && (
        <button
          type="button"
          onClick={() => {
            setFailed(false);
            retry(attempt + 1);
          }}
        >
          重试区域定位
        </button>
      )}
    </div>
  );
}
