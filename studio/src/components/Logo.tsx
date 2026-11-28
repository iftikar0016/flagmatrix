/** A 3×3 flag matrix: every cell passes except one pair. */
export function Logo({ size = 22 }: { size?: number }) {
  const cells = [
    [0, 0, 'a'], [1, 0, 'd'], [2, 0, 'd'],
    [0, 1, 'd'], [1, 1, 'a'], [2, 1, 'r'],
    [0, 2, 'd'], [1, 2, 'd'], [2, 2, 'a'],
  ] as const;
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {cells.map(([x, y, k]) => (
        <rect key={`${x}${y}`} x={1 + x * 7.66} y={1 + y * 7.66} width="6.4" height="6.4" rx="1.8" className={`logo-${k}`} />
      ))}
    </svg>
  );
}
